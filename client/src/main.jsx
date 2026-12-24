import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import {lazy,Suspense} from 'react'
const Operations=lazy(()=>import('../components/Operations'))

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {location.pathname==='/operations'?<Suspense fallback="Opening desk?"><Operations/></Suspense>:<App/>}
  </StrictMode>,
)
