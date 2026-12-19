import QRCode from 'qrcode'
export const show = (canvas, url) => QRCode.toCanvas(canvas, url, { width: 248, margin: 3 })
