import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles/app.css'
import './styles/exam-workspace.css'

const rootElement = document.getElementById('root')

if (!rootElement) {
  throw new Error('Không tìm thấy phần tử root của Desktop Kiosk.')
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
