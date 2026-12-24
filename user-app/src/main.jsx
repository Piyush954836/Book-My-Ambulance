import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { Family } from './screens/Extras.jsx'
const family = new URLSearchParams(location.hash.slice(1)).get('family')

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {family ? <Family token={family}/> : <App />}
  </StrictMode>,
)
