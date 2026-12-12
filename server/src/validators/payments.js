import { z } from 'zod';
import { PAYMENT_MODES } from '@webx/shared/constants.js';
import { objectId, optStr, minor, businessDate } from './common.js';

export const PAYMENT_PURPOSES = ['advance', 'part', 'final'];

export const paymentBody = z
  .object({
    invoice: objectId.optional().nullable(), // empty: record now, link to an invoice later
    payerName: optStr(120),
    purpose: z.enum(PAYMENT_PURPOSES).optional(),
    date: businessDate,
    amount: minor.min(0, 'Amount cannot be negative'),
    tds: minor.min(0, 'TDS cannot be negative').default(0),
    mode: z.enum(PAYMENT_MODES),
    reference: optStr(80),
    bankAccount: objectId.optional().nullable(),
    exchangeRate: z.number().positive().max(100000).optional(),
    notes: optStr(1000),
  })
  .refine((v) => v.amount + v.tds > 0, { path: ['amount'], message: 'Enter the amount received' });

export const attachBody = z.object({ invoice: objectId, purpose: z.enum(PAYMENT_PURPOSES).optional() });

export const voidBody = z.object({ reason: z.string().trim().min(3, 'Give a reason (min 3 characters)').max(500) });

export const listPaymentsQuery = z.object({
  invoice: objectId.optional(),
  client: objectId.optional(),
  mode: z.enum(PAYMENT_MODES).optional(),
  status: z.enum(['active', 'void']).optional(),
  linked: z.enum(['0', '1']).optional(), // 0: only payments not yet attached to an invoice
  from: businessDate.optional(),
  to: businessDate.optional(),
});
