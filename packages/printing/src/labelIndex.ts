/*
 * Product labels for the Bluetooth label printer:
 *
 *   const job = buildLabelJob([{ product, copies: 3 }], { size: { width: 50, height: 25 }, shopName })
 *   const driver = createTsplLabelDriver({ rasterize })   // TSPL: not yet tried on the shop's printer
 *   await transport.send(await driver.build(job))
 */
export * from './labels'
export * from './tspl'
