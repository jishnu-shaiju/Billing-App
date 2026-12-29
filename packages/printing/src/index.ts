/*
 * @shop/printing: receipts and reports for the Bluetooth thermal printer.
 *
 *   const doc = buildReceipt(bill, shop, options)            // what to print
 *   const driver = createEscPosDriver({ paperWidth, rasterize: createCanvasRasterizer() })
 *   await printJob(transport, driver, doc, receiptCopies(settings.receiptCopies))
 *
 * No Bluetooth, DOM (except canvasRaster.ts) or database code here.
 */
export * from './paper'
export * from './raster'
export * from './escpos'
export * from './layout'
export * from './encode'
export * from './driver'
export * from './upiQr'
export * from './receipt'
export * from './sampleReceipt'
export * from './registerReport'
export * from './canvasRaster'
export * from './labelIndex'
