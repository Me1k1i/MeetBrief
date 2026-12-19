export function modelLabel(model: string) {
  return model === 'gpt-6-luna' ? 'GPT-6 Luna' : model === 'gpt-6.2-sol' ? 'GPT-6.2 Sol' : model
}

export function localDate(iso: string, time = true) {
  return new Date(iso).toLocaleString('ru-RU', {
    dateStyle: 'medium',
    timeStyle: time ? 'short' : undefined,
  })
}

export function retentionLabel(days: number) {
  return days === 1 ? '1 день' : days + ' дней'
}
