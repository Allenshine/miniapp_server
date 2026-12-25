// Version 2-L, one byte segment and a fixed mask for local 20-character passes.
import { check } from './core.mjs'

function multiply(a, b) {
  let value = 0
  for (; b; b >>= 1) {
    if (b & 1) value ^= a
    a = (a << 1) ^ (a & 128 ? 0x11d : 0)
  }
  return value
}
function codewords(text) {
  check(/^[a-f0-9]{20}$/.test(text), '无效的入场码')
  const bits =
    '0100' + '00010100' + [...text].map((c) => c.charCodeAt(0).toString(2).padStart(8, '0')).join('') + '0000'
  const data = bits.match(/.{8}/g).map((v) => parseInt(v, 2))
  while (data.length < 34) data.push(data.length % 2 ? 17 : 236)
  let poly = [1]
  for (let i = 0, factor = 1; i < 10; i++, factor = multiply(factor, 2)) {
    const next = [...poly, 0]
    poly.forEach((x, n) => {
      next[n + 1] ^= multiply(x, factor)
    })
    poly = next
  }
  const block = [...data, ...Array(10).fill(0)]
  for (let i = 0; i < data.length; i++) {
    const high = block[i]
    poly.forEach((x, n) => {
      block[i + n] ^= multiply(x, high)
    })
  }
  return [...data, ...block.slice(34)].map((x) => x.toString(2).padStart(8, '0')).join('')
}
export function matrix(ticket) {
  const bits = codewords(ticket)
  const cells = Array.from({ length: 25 }, () => Array(25).fill(null))
  const put = (x, y, value) => {
    if (x >= 0 && y >= 0 && x < 25 && y < 25) cells[y][x] = Number(value)
  }
  for (let k = 0; k < 25; k++) {
    put(6, k, k % 2 === 0)
    put(k, 6, k % 2 === 0)
  }
  for (const [x, y] of [
    [3, 3],
    [21, 3],
    [3, 21],
    [18, 18],
  ]) {
    const size = x === 18 ? 2 : 4
    for (let dx = -size; dx <= size; dx++)
      for (let dy = -size; dy <= size; dy++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy))
        put(x + dx, y + dy, size === 2 ? d !== 1 : d !== 4 && d !== 2)
      }
  }
  const format = (i) => (0x77c4 >> i) & 1
  for (let i = 0; i < 15; i++) {
    if (i < 8) put(8, i < 6 ? i : i + 1, format(i))
    else put(i === 8 ? 7 : 14 - i, 8, format(i))
    if (i < 8) put(24 - i, 8, format(i))
    else put(8, 10 + i, format(i))
  }
  put(8, 17, 1)
  let index = 0,
    up = true
  for (let right = 24; right > 0; right -= 2) {
    if (right === 6) right--
    for (let i = 0; i < 25; i++) {
      const y = up ? 24 - i : i
      for (const x of [right, right - 1])
        if (cells[y][x] === null) put(x, y, Number(bits[index++] ?? 0) ^ Number((x + y) % 2 === 0))
    }
    up = !up
  }
  return cells
}
export function ticketSVG(ticket) {
  const paths = matrix(ticket)
    .map((row, y) => row.map((v, x) => (v ? 'M' + x + ' ' + y + 'h1v1h-1Z' : '')).join(''))
    .join('')
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 33 33" width="198" height="198" shape-rendering="crispEdges"><rect x="-4" y="-4" width="33" height="33" fill="white"/><path d="' +
    paths +
    '"/></svg>'
  )
}
