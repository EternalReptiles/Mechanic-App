import type { Job, StockItem } from './types';

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * What a job made: sales ex GST minus what the parts cost you. A part's cost comes from the line
 * (e.g. a scanned supplier invoice) or the stock item it came from. Card fees come off too. Labour has no cost here – it's your time.
 */
export function jobProfit(job: Pick<Job, 'lineItems' | 'partsCosts' | 'cardFees'>, stock: Map<string, StockItem>) {
  let sales = 0, partsCost = 0, missing = 0;
  // Supplier invoices scanned to record the cost: that's what the parts really cost, so use it instead of line costs.
  const recorded = job.partsCosts ?? [];
  for (const l of job.lineItems) {
    const amount = (Number(l.qty) || 0) * (Number(l.unitPrice) || 0);
    sales += amount;
    if (recorded.length || l.type !== 'part' || amount === 0) continue;
    const cost = l.cost ?? (l.stockId ? stock.get(l.stockId)?.cost : undefined);
    if (cost === undefined || cost === null) missing += 1;
    else partsCost += cost * (Number(l.qty) || 0);
  }
  if (recorded.length) partsCost = recorded.reduce((s, c) => s + (Number(c.total) || 0), 0);
  // Card payment fees (Stripe + Spannr) come out of what you make too.
  const cardFees = Number(job.cardFees) || 0;
  return { sales: r2(sales), recorded: recorded.length > 0, partsCost: r2(partsCost), cardFees: r2(cardFees), profit: r2(sales - partsCost - cardFees), missing };
}
