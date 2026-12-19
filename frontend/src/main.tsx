import { createRoot } from 'react-dom/client'
import '@fontsource-variable/manrope'
import './styles/globals.scss'
import App from './app/App'

const theme = localStorage.getItem('theme')
if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme

createRoot(document.getElementById('root')!).render(<App />)
