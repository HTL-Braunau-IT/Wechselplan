import { isInternetsperreEnabled } from '@/lib/internetsperre/config'
import { startInternetsperreWorker } from '@/lib/internetsperre/worker'

// Node-runtime start-up, imported only from instrumentation.ts.
if (isInternetsperreEnabled()) startInternetsperreWorker()
