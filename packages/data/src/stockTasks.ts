/*
 * Stock work beyond a single correction: the stock table, counting, wastage,
 * repacking, the reorder list with festival seasons, and expiry dates.
 * Every change to stock here is a row added with addStockMovement (stock.ts).
 */
export * from './stockTasks/table'
export * from './stockTasks/counts'
export * from './stockTasks/wastage'
export * from './stockTasks/repack'
export * from './stockTasks/reorder'
export * from './stockTasks/expiry'
export * from './stockTasks/countSheet'
