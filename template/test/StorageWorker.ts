/** Local workerd entry. Model the pre-migration site using the same D1 binding as the upgraded Worker. */
import type { Env } from '../src/Env.ts'
import worker from '../src/Worker.ts'

export default {
  ...worker,
  fetch(request, env) {
    const { BLOBS: _bucket, ...legacy } = env
    const storage = request.headers.get('x-test-storage') === 'd1' ? legacy : env
    // Test the early PUT refusal without sending a large body into a closing socket.
    const length = request.headers.get('x-test-content-length')
    if (length === null) return worker.fetch(request, storage)
    const local = new Request(request)
    local.headers.set('content-length', length)
    return worker.fetch(local, storage)
  },
} satisfies ExportedHandler<Env>
