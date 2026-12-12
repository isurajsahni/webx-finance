import { useState } from 'react';
import { Link2 } from 'lucide-react';
import { PAYMENT_MODE_LABELS } from '@webx/shared/constants.js';
import { formatMoney } from '@webx/shared/money.js';
import { formatShortDate } from '@webx/shared/fy.js';
import { api } from '@/api/client';
import { useApiMutation, useInvoices, usePayments } from '@/api/hooks';
import { Button, Card, CardHeader, Field, Modal, ModalFooter, Select } from '@/components/ui';
import { PURPOSES, PurposePicker, autoPurpose } from './RecordPaymentForm';

const INVALIDATE = [['payments'], ['invoices'], ['clients']];
const paying = (p) => p.amount + (p.tds || 0);

/**
 * Attach an unlinked payment to an invoice. With `invoice` the invoice is fixed;
 * without it the person picks one of the open invoices the payment fits into.
 */
export function AttachForm({ payment, invoice: fixedInvoice, onDone, onCancel }) {
  const open = useInvoices({ status: 'open', limit: 100, sort: '-issueDate' }, { enabled: !fixedInvoice });
  const fits = (open.data?.items || []).filter((i) => i.currency === payment.currency && i.balanceDue >= paying(payment));
  const [invoiceId, setInvoiceId] = useState(fixedInvoice?._id || '');
  const [chosen, setChosen] = useState(null);
  const invoice = fixedInvoice || fits.find((i) => i._id === invoiceId);
  const after = invoice ? invoice.balanceDue - paying(payment) : 0;
  const auto = autoPurpose(invoice, paying(payment));
  const purpose = !invoice ? null : after <= 0 ? 'final' : chosen && chosen !== 'final' ? chosen : auto;

  const attach = useApiMutation(() => api.post(`/payments/${payment._id}/attach`, { invoice: invoice._id, purpose }), {
    invalidate: INVALIDATE,
    success: (r) => `Attached to invoice ${r.data.invoice?.number}${r.data.invoice?.status === 'paid' ? ' · now fully paid' : ''}`,
    onSuccess: (r) => onDone?.(r.data),
  });

  return (
    <div className="space-y-4">
      {!fixedInvoice && (
        <Field label="Attach to invoice" hint={open.isSuccess && !fits.length ? `No open invoice has ${formatMoney(paying(payment), payment.currency)} or more left to pay.` : undefined}>
          <Select value={invoiceId} onChange={(e) => { setInvoiceId(e.target.value); setChosen(null); }}>
            <option value="">{open.isPending ? 'Loading…' : 'Choose an invoice'}</option>
            {fits.map((i) => (
              <option key={i._id} value={i._id}>{i.number || 'Draft'} · {i.snapshot.client.name} · due {formatMoney(i.balanceDue, i.currency)}</option>
            ))}
          </Select>
        </Field>
      )}
      {invoice && (
        <>
          <div className="grid grid-cols-3 gap-3 rounded-xl bg-panel px-4 py-3 text-sm">
            <div><p className="text-xs text-muted">Balance now</p><p className="font-bold tabular-nums">{formatMoney(invoice.balanceDue, invoice.currency)}</p></div>
            <div><p className="text-xs text-muted">This payment</p><p className="font-bold tabular-nums text-emerald-600">− {formatMoney(paying(payment), payment.currency)}</p></div>
            <div><p className="text-xs text-muted">Balance after</p><p className={`font-bold tabular-nums ${after === 0 ? 'text-emerald-600' : 'text-brand-600'}`}>{formatMoney(Math.max(0, after), invoice.currency)}{after === 0 && ' ✓'}</p></div>
          </div>
          <Field label="What is this payment?">
            <PurposePicker value={purpose} onChange={(p) => setChosen(p)} />
          </Field>
          {chosen === 'final' && after > 0 && (
            <p className="-mt-2 text-xs text-amber-700">A final payment must clear the balance. This one leaves {formatMoney(after, invoice.currency)}, so it is recorded as a {PURPOSES.find((p) => p.value === purpose).label.toLowerCase()}.</p>
          )}
        </>
      )}
      {/* In a modal (with Cancel) the footer sticks to the bottom; on a page it is a plain row. */}
      {(() => {
        const buttons = (
          <>
            {onCancel && <Button variant="secondary" onClick={onCancel}>Cancel</Button>}
            <Button disabled={!invoice} loading={attach.isPending} onClick={() => attach.mutate()}><Link2 className="size-4" /> Attach payment</Button>
          </>
        );
        return onCancel ? <ModalFooter>{buttons}</ModalFooter> : <div className="flex justify-end gap-2">{buttons}</div>;
      })()}
    </div>
  );
}

/** On an invoice: payments received but not linked yet, ready to attach in one click. */
export function UnlinkedPaymentsCard({ invoice }) {
  const canTake = !['paid', 'cancelled'].includes(invoice.status);
  const list = usePayments({ linked: '0', status: 'active', limit: 50 }, { enabled: canTake });
  const [attaching, setAttaching] = useState(null);
  const items = (list.data?.items || []).filter((p) => p.currency === invoice.currency);
  if (!canTake || !items.length) return null;

  return (
    <Card>
      <CardHeader title="Payments not linked yet" description="Money you recorded without an invoice. Attach one to take it off this invoice's balance." />
      <ul className="divide-y divide-line/60">
        {items.map((p) => {
          const fits = paying(p) <= invoice.balanceDue;
          return (
            <li key={p._id} className="flex items-center justify-between gap-3 px-5 py-3 text-sm">
              <div className="min-w-0">
                <p className="font-bold tabular-nums text-ink">{formatMoney(paying(p), p.currency)}</p>
                <p className="truncate text-xs text-muted">
                  {formatShortDate(p.date)} · {p.payerName || p.snapshot?.client?.name || 'Unknown payer'} · {PAYMENT_MODE_LABELS[p.mode]}{p.reference ? ` · ${p.reference}` : ''}
                </p>
              </div>
              <Button size="sm" variant={fits ? 'secondary' : 'ghost'} disabled={!fits} title={fits ? undefined : 'More than the balance due'} onClick={() => setAttaching(p)}>
                <Link2 className="size-3.5" /> Attach
              </Button>
            </li>
          );
        })}
      </ul>
      <Modal open={!!attaching} onClose={() => setAttaching(null)} title={`Attach to invoice ${invoice.number || ''}`.trim()} size="sm">
        {attaching && <AttachForm payment={attaching} invoice={invoice} onCancel={() => setAttaching(null)} onDone={() => setAttaching(null)} />}
      </Modal>
    </Card>
  );
}
