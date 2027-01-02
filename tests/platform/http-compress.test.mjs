import test from 'node:test'
import assert from 'node:assert/strict'
import {brotliDecompressSync,gunzipSync} from 'node:zlib'
import {compressBody,etagFor,notModified,pickEncoding} from '../../deploy/http-compress.mjs'

test('pickEncoding prefers brotli, then gzip, else identity',()=>{
  assert.equal(pickEncoding({headers:{'accept-encoding':'gzip, deflate, br'}}),'br')
  assert.equal(pickEncoding({headers:{'accept-encoding':'gzip'}}),'gzip')
  assert.equal(pickEncoding({headers:{}}),null)
})
test('compressBody round-trips and skips small/incompressible bodies',async()=>{
  const body=Buffer.from('humanoit '.repeat(1000))
  const br=await compressBody('t1',body,'br')
  assert(br.body.length<body.length)
  assert(brotliDecompressSync(br.body).equals(body))
  const gz=await compressBody('t1',body,'gzip')
  assert(gunzipSync(gz.body).equals(body))
  assert.equal(await compressBody('t2',Buffer.from('x'),'br'),null)
  assert.equal(await compressBody('t3',body,null),null)
})
test('etag revalidation matches exact and star',()=>{
  const etag=etagFor(1234,1700000000000)
  assert(notModified({headers:{'if-none-match':etag}},etag))
  assert(notModified({headers:{'if-none-match':'*'}},etag))
  assert(!notModified({headers:{'if-none-match':'"other"'}},etag))
  assert(!notModified({headers:{}},etag))
})
