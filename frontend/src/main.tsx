import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app/app.css'
import App from './app/App'
import './pwa'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
