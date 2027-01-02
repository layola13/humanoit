// First-screen transfer is dominated by uncompressed JS and character
// buffers over the preview tunnel. Compress compressible bodies once and
// cache the result; callers keep their own cache/privacy headers.
import {brotliCompress,constants,gzip} from 'node:zlib'
import {promisify} from 'node:util'
const brotli=promisify(brotliCompress),gz=promisify(gzip)
const cache=new Map()
const MAX_ENTRIES=512
export function pickEncoding(req){
  const accept=req.headers['accept-encoding']||''
  if(/\bbr\b/.test(accept))return 'br'
  if(/\bgzip\b/.test(accept))return 'gzip'
  return null
}
// Returns {body,encoding} or null when compression is not worthwhile.
export async function compressBody(key,bytes,encoding){
  if(!encoding||bytes.length<1024)return null
  const cacheKey=encoding+':'+key+':'+bytes.length
  let hit=cache.get(cacheKey)
  if(!hit){
    hit=encoding==='br'?await brotli(bytes,{params:{[constants.BROTLI_PARAM_QUALITY]:5}}):await gz(bytes,{level:6})
    if(hit.length>=bytes.length)return null
    if(cache.size>=MAX_ENTRIES)cache.clear()
    cache.set(cacheKey,hit)
  }
  return {body:hit,encoding}
}
export function etagFor(size,mtimeMs){return '"'+size.toString(36)+'-'+Math.floor(mtimeMs).toString(36)+'"'}
export function notModified(req,etag){
  const inm=req.headers['if-none-match']
  return !!inm&&(inm==='*'||inm.split(',').map(s=>s.trim()).includes(etag))
}
