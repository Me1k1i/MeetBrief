import { ApiError } from '../../shared/api'

export const acceptedFiles = '.txt,.md,.vtt,.srt,.docx'
const timing = /^(?:\d+:)?\d{2}:\d{2}[.,]\d{3}\s*-->\s*(?:\d+:)?\d{2}:\d{2}[.,]\d{3}(?:\s+.*)?$/
const entities: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  nbsp: ' ',
  quot: '"',
  apos: "'",
  lrm: '',
  rlm: '',
}

function cueText(lines: string[]) {
  return lines
    .join('\n')
    .replace(/<v(?:\.[^\s>]+)*\s+([^>]+)>/gi, (_, name: string) => '\n' + name.trim() + ' — ')
    .replace(/<\/?(?:c|v|i|u|b|font|lang|ruby|rt)(?:[.\s][^>]*)?>|<[\d:.]+>/gi, '')
    .replace(/&(\w+);/g, (entity, key) => entities[key] ?? entity)
    .trim()
}

async function subtitles(file: File) {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let buffer = ''
  let block: string[] = []
  const output: BlobPart[] = []
  let speech = ''

  function finish() {
    const lines = block
    block = []
    if (!lines.length || /^(NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) return

    const index = lines.findIndex((line) => timing.test(line))
    if (index < 0 && /^WEBVTT(?:\s|$)/.test(lines[0])) return
    if (index < 0 || lines.slice(index + 1).some((line) => timing.test(line))) {
      throw new ApiError(
        'Не удалось распознать блок субтитров в «' + file.name + '». Проверьте разметку и интервалы.',
        400,
      )
    }

    const text = cueText(lines.slice(index + 1))
    if (text) speech += text + '\n'
    if (speech.length >= 65536) {
      output.push(new Blob([speech]))
      speech = ''
    }
  }

  for (let offset = 0; offset < file.size; offset += 65536) {
    const end = Math.min(file.size, offset + 65536)
    const bytes = await file.slice(offset, end).arrayBuffer()
    buffer += decoder.decode(bytes, { stream: end !== file.size })
    const lines = buffer.split(/\r\n|\n|\r(?!$)/)
    buffer = lines.pop()!
    for (const raw of lines) {
      const line = raw.trim()
      if (line) block.push(line)
      else finish()
    }
  }

  if (buffer.trim()) block.push(buffer.trim())
  finish()
  if (speech) output.push(speech.trimEnd())
  return output
}

async function word(file: File) {
  const invalid = new ApiError(
    'Не удалось прочитать «' + file.name + '». Выберите DOCX без пароля или экспортируйте текст в VTT.',
    400,
  )
  const limit = 16 * 1024 * 1024
  if (file.size > limit * 2)
    throw new ApiError('Документ больше 32 МБ. Экспортируйте расшифровку в TXT или VTT.', 413)
  const { Unzip, UnzipInflate } = await import('fflate')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let xml = ''
  let size = 0
  let complete = false
  let failed = false
  const archive = new Unzip((entry) => {
    if (entry.name !== 'word/document.xml') return
    entry.ondata = (error, bytes, final) => {
      if (error || failed || (size += bytes.length) > limit) {
        failed = true
        return
      }
      xml += decoder.decode(bytes, { stream: !final })
      complete = final
    }
    entry.start()
  })
  archive.register(UnzipInflate)
  try {
    for (let offset = 0; offset < file.size && !complete; offset += 8192) {
      const end = Math.min(file.size, offset + 8192)
      archive.push(new Uint8Array(await file.slice(offset, end).arrayBuffer()), end === file.size)
      if (failed) throw invalid
    }
  } catch {
    throw invalid
  }

  if (!complete || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw invalid

  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.querySelector('parsererror')) throw invalid
  const paragraphs: string[] = []
  for (const paragraph of doc.getElementsByTagNameNS('*', 'p')) {
    let line = ''
    for (const node of paragraph.getElementsByTagName('*')) {
      if (node.localName === 't') line += node.textContent
      else if (node.localName === 'tab') line += '\t'
      else if (node.localName === 'br' || node.localName === 'cr') line += '\n'
    }

    if (line.trim()) paragraphs.push(line.trim())
  }

  return [paragraphs.join('\n')]
}

export async function transcript(file: File) {
  const extension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0]
  if (!extension || !acceptedFiles.split(',').includes(extension))
    throw new ApiError('Выберите TXT, MD, VTT, SRT или DOCX.', 400)
  if (file.size === 0) throw new ApiError('Файл «' + file.name + '» пуст.', 400)
  if (extension === '.txt' || extension === '.md') return file

  const parts = extension === '.docx' ? await word(file) : await subtitles(file)
  const result = new File(parts, file.name.slice(0, -extension.length) + '.txt', {
    type: 'text/plain;charset=utf-8',
  })
  if (!result.size) throw new ApiError('В «' + file.name + '» нет текста расшифровки.', 400)
  return result
}
