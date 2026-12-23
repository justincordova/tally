import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClientProvider } from '@tanstack/react-query'
import { IconContext } from '@phosphor-icons/react'
import { createQueryClient } from '@/api/query-client'
import App from '@/App'
import '@/index.css'

const queryClient = createQueryClient()

const rootElement = document.getElementById('root')
if (!rootElement) throw new Error('Root element #root not found in the document')

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <IconContext value={{ weight: 'bold' }}>
        <App />
      </IconContext>
    </QueryClientProvider>
  </StrictMode>,
)
