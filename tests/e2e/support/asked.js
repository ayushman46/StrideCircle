/**
 * What a request is in the checks that nothing leaves the device, or null for one that cannot leave it. WebKit tells of a
 * chosen file that is read in the browser as of a request: GET blob:<our own address>/<id>, with no body. Nothing else is
 * passed over, and an address that is not ours is written out in full.
 */
export const askedFor = (request, origin) => {
  const url = request.url()
  const body = request.postData()
  const isOwnBlob = url.startsWith(`blob:${origin}/`) && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(url.slice(`blob:${origin}/`.length))
  if (isOwnBlob && request.method() === 'GET' && body === null) return null
  return `${request.method()} ${url.startsWith(`${origin}/`) ? url.slice(origin.length) : url}${body === null ? '' : ' with a body'}`
}

/** From now on, one line for each thing the open page asks for. */
export const listen = (page) => {
  const { origin } = new URL(page.url())
  const asked = []
  page.on('request', (request) => {
    const line = askedFor(request, origin)
    if (line) asked.push(line)
  })
  page.on('websocket', () => asked.push('a socket'))
  return asked
}
