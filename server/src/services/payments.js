import mongoose from 'mongoose';
import { BankAccount, Invoice, Payment, Settings } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { allocateNumber } from './numbering.js';
import { applyPaymentState, finalizeInvoice, refreshAutoNote } from './invoices.js';

/**
 * Recalculate an invoice's paid / TDS / balance / status from its active
 * payments. Always derived from the payments themselves, so it is safe to call
 * any number of times.
 */
export async function syncInvoicePayments(invoiceId) {
  const [sum] = await Payment.aggregate([
    { $match: { invoice: new mongoose.Types.ObjectId(String(invoiceId)), status: 'active' } },
    { $group: { _id: null, amount: { $sum: '$amount' }, tds: { $sum: '$tds' } } },
  ]);
  const inv = await Invoice.findById(invoiceId);
  inv.amountPaid = sum?.amount ?? 0;
  inv.tdsAmount = sum?.tds ?? 0;
  const before = inv.status;
  applyPaymentState(inv);
  await refreshAutoNote(inv);
  if (inv.status !== before) inv.$locals.auditAction = 'status';
  await inv.save();
  return inv;
}

async function resolveAccount(id, mode, invoice) {
  if (id) {
    const acc = await BankAccount.findById(id);
    if (!acc) throw ApiError.badRequest('Account not found', [{ path: 'bankAccount', message: 'Account not found' }]);
    return acc;
  }
  if (mode === 'cash') return BankAccount.findOne({ kind: 'cash', isActive: true }).sort({ isSystem: -1 });
  return (invoice.bankAccount && (await BankAccount.findById(invoice.bankAccount))) || BankAccount.findOne({ isDefault: true, isActive: true });
}

const fmt = (minor, currency) => `${currency === 'INR' ? '₹' : `${currency} `}${(minor / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/**
 * What a payment is, as printed on the receipt and invoice. Settling the balance is
 * always "final"; otherwise the chosen type is kept (advance / part), or worked out:
 * the first payment on an advance invoice is the advance, anything else a part payment.
 */
export function paymentPurpose(invoice, settledBefore, balanceAfter, requested) {
  if (balanceAfter <= 0) return 'final';
  if (requested === 'final') {
    throw ApiError.badRequest('A final payment clears the balance', [
      { path: 'amount', message: `A final payment clears the balance of ${fmt(invoice.total - settledBefore, invoice.currency)}. Enter that, or choose Part payment.` },
    ]);
  }
  if (requested) return requested;
  if (invoice.split?.type === 'advance' && settledBefore === 0) return 'advance';
  return 'part';
}

const clientSnapshot = (c = {}) => (({ name, secondaryName, address, city, state, pincode, country, phone, email, gstin, logo }) => ({ name, secondaryName, address, city, state, pincode, country, phone, email, gstin, logo }))(c);

/** Checks an invoice can take `amount + tds` and returns what is settled and left on it. */
async function payableInvoice(id, amount, tds) {
  const invoice = await Invoice.findById(id);
  if (!invoice) throw ApiError.badRequest('Invoice not found', [{ path: 'invoice', message: 'Invoice not found' }]);
  if (invoice.status === 'cancelled') throw ApiError.conflict('This invoice is cancelled');
  if (invoice.status === 'paid') throw ApiError.conflict('This invoice is already fully paid');
  // Receiving money means the invoice has gone to the client: finalise (and number) it first.
  if (invoice.status === 'draft') await finalizeInvoice(invoice);
  const settled = invoice.amountPaid + invoice.tdsAmount;
  const remaining = invoice.total - settled;
  if (amount + tds > remaining) {
    throw ApiError.badRequest('More than the balance due', [{ path: 'amount', message: `Balance due is ${fmt(remaining, invoice.currency)}` }]);
  }
  return { invoice, settled, remaining };
}

/** Fields that tie a payment to an invoice (or, with no invoice, leave it unlinked). */
function linkFields(invoice, settled, remaining, amount, tds, requested) {
  if (!invoice) return { invoice: null, invoiceNumber: undefined, client: null, purpose: undefined, previouslyReceived: 0, balanceAfter: 0 };
  return {
    invoice: invoice._id,
    invoiceNumber: invoice.number,
    client: invoice.client,
    previouslyReceived: settled,
    balanceAfter: remaining - amount - tds,
    purpose: paymentPurpose(invoice, settled, remaining - amount - tds, requested),
  };
}

export async function recordPayment(body, proof) {
  const linked = body.invoice ? await payableInvoice(body.invoice, body.amount, body.tds) : null;
  const invoice = linked?.invoice;
  const currency = invoice?.currency || 'INR';

  const account = await resolveAccount(body.bankAccount, body.mode, invoice || {});
  const settings = await Settings.get();
  const company = settings.company;
  const rate = currency === 'INR' ? 1 : body.exchangeRate || invoice.exchangeRate;

  const payment = new Payment({
    receiptNumber: 'pending',
    ...linkFields(invoice, linked?.settled, linked?.remaining, body.amount, body.tds, body.purpose),
    payerName: body.payerName || undefined,
    date: body.date,
    amount: body.amount,
    tds: body.tds,
    currency,
    exchangeRate: rate,
    amountInr: Math.round(body.amount * rate),
    tdsInr: Math.round(body.tds * rate),
    mode: body.mode,
    reference: body.reference,
    bankAccount: account?._id,
    notes: body.notes,
    proof,
    snapshot: {
      client: invoice ? clientSnapshot(invoice.snapshot.client) : { name: body.payerName || '' },
      company: { name: company.name, tagline: company.tagline, address: company.address, phones: company.phones, email: company.email, website: company.website },
      bank: account ? { kind: account.kind, label: account.label, bankName: account.bankName, accountNumber: account.accountNumber } : undefined,
      invoice: invoice ? { number: invoice.number, total: invoice.total, title: invoice.items[0]?.title, issueDate: invoice.issueDate } : undefined,
    },
  });
  await payment.validate(); // before consuming a receipt number
  const { number, seq, fy } = await allocateNumber('receipt', body.date);
  Object.assign(payment, { receiptNumber: number, seq, fy });
  await payment.save();

  const updated = invoice ? await syncInvoicePayments(invoice._id) : null;
  return { payment, invoice: updated };
}

/** Attach an unlinked payment to an invoice: the invoice's balance drops by the payment. */
export async function attachPayment(payment, invoiceId, purpose) {
  if (payment.status === 'void') throw ApiError.conflict('This payment is void');
  if (payment.invoice) throw ApiError.conflict(`This payment is already on invoice ${payment.invoiceNumber}. Unlink it first.`);
  const { invoice, settled, remaining } = await payableInvoice(invoiceId, payment.amount, payment.tds);
  if (invoice.currency !== payment.currency) throw ApiError.conflict(`This payment is in ${payment.currency}; the invoice is in ${invoice.currency}.`);
  payment.set(linkFields(invoice, settled, remaining, payment.amount, payment.tds, purpose));
  payment.payerName ||= payment.snapshot?.client?.name || undefined;
  payment.snapshot.client = clientSnapshot(invoice.snapshot.client);
  payment.snapshot.invoice = { number: invoice.number, total: invoice.total, title: invoice.items[0]?.title, issueDate: invoice.issueDate };
  payment.$locals.auditAction = 'attach';
  await payment.save();
  return { payment, invoice: await syncInvoicePayments(invoice._id) };
}

/** Take a payment off its invoice (attached by mistake). It goes back to the unlinked list. */
export async function detachPayment(payment) {
  if (payment.status === 'void') throw ApiError.conflict('This payment is void');
  if (!payment.invoice) throw ApiError.conflict('This payment is not linked to an invoice');
  const invoiceId = payment.invoice;
  payment.set(linkFields(null));
  payment.snapshot.client = { name: payment.payerName || payment.snapshot?.client?.name || '' };
  payment.snapshot.invoice = undefined;
  payment.$locals.auditAction = 'detach';
  await payment.save();
  const invoice = (await Invoice.exists({ _id: invoiceId })) ? await syncInvoicePayments(invoiceId) : null;
  return { payment, invoice };
}

/** "Already paid" on the invoice form: record each payment received before billing, oldest first, each with its own receipt. */
export async function recordPastPayments(invoice, paid) {
  const payments = [];
  let updated = invoice;
  for (const p of [...paid].sort((a, b) => new Date(a.date) - new Date(b.date))) {
    const res = await recordPayment({ ...p, invoice: invoice._id });
    payments.push(res.payment);
    updated = res.invoice;
  }
  return { payments, invoice: updated };
}

export async function voidPayment(payment, reason, user) {
  if (payment.status === 'void') throw ApiError.conflict('This payment is already void');
  payment.status = 'void';
  payment.voidReason = reason;
  payment.voidedAt = new Date();
  payment.voidedBy = user._id;
  payment.$locals.auditAction = 'void';
  await payment.save();
  const invoice = payment.invoice ? await syncInvoicePayments(payment.invoice) : null;
  return { payment, invoice };
}
