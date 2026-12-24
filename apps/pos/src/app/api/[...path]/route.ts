import { apiProxy } from '@platform/ui/server'

const handler = apiProxy((path) => path.startsWith('v1/') && !path.startsWith('v1/platform/'))
export { handler as DELETE, handler as GET, handler as PATCH, handler as POST, handler as PUT }
