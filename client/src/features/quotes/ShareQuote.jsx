import { useEffect, useState } from 'react';
import { Download, Mail, Share2 } from 'lucide-react';
import { toast } from 'sonner';
import { formatMoney } from '@webx/shared/money.js';
import { formatLongDate } from '@webx/shared/fy.js';
import { fileSafe } from '@webx/shared/numbering.js';
import { api } from '@/api/client';
import { Button, Field, Input, Modal, Textarea } from '@/components/ui';

export function ShareQuote({ quote, onClose }) {
  const { client, company } = quote.snapshot;
  const [email, setEmail] = useState(client.email || '');
  const [subject, setSubject] = useState(['Quotation', quote.number, quote.proposal?.project].filter(Boolean).join(' · '));
  const [message, setMessage] = useState(
    `Hi ${client.contactPerson || client.name},\n\nPlease review our quotation${quote.proposal?.project ? ' for ' + quote.proposal.project : ''}. The total is ${formatMoney(quote.total, quote.currency)}, valid until ${formatLongDate(quote.validUntil)}.\n\nLet me know if you’d like any changes.\n\nThanks,\n${company.name}`,
  );
  const [file, setFile] = useState(null);
  const url = `/quotes/${quote._id}/pdf?download=1`;
  // Prepare the file before the click so the share sheet retains user activation.
  useEffect(() => {
    if (!navigator.canShare || !navigator.share) return;
    const controller = new AbortController();
    api.get(url, { responseType: 'blob', signal: controller.signal }).then(({ data }) => {
      if (data.type !== 'application/pdf') return;
      const pdf = new File([data], `Quotation-${fileSafe(quote.number || 'Draft')}.pdf`, { type: data.type });
      if (navigator.canShare({ files: [pdf] })) setFile(pdf);
    }).catch(() => { /* Download and email remain available. */ });
    return () => controller.abort();
  }, [url, quote.number]);

  async function share() {
    try {
      await navigator.share({ files: [file], title: subject, text: message });
    } catch (error) {
      if (error.name !== 'AbortError') toast.error('Could not share the PDF. Download it and attach it manually.');
    }
  }

  const recipient = encodeURIComponent(email.trim()).replace(/%40/g, '@');
  return (
    <Modal open onClose={onClose} title="Share quotation">
      <div className="space-y-4">
        {quote.status === 'draft' && <p className="text-sm font-semibold text-amber-700">This PDF has a draft watermark. Finalise the quotation for a numbered copy.</p>}
        {quote.displayStatus === 'expired' && <p className="text-sm font-semibold text-amber-700">This quotation has expired. Edit its validity before sharing.</p>}
        <Field label="Email recipient"><Input type="email" value={email} onChange={e => setEmail(e.target.value)} /></Field>
        <Field label="Subject"><Input value={subject} onChange={e => setSubject(e.target.value)} /></Field>
        <Field label="Message"><Textarea rows={8} value={message} onChange={e => setMessage(e.target.value)} /></Field>
        {file && <Button onClick={share}><Share2 className="size-4" /> Share PDF via device</Button>}
        <p className="text-sm text-muted">For email, download the PDF and attach it to the draft in your email app. You review and send it there. Sharing does not change the quotation status.</p>
        <div className="flex flex-wrap gap-2">
          <Button as="a" variant="secondary" href={`/api${url}`}><Download className="size-4" /> Download PDF</Button>
          <Button as="a" href={`mailto:${recipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message)}`}><Mail className="size-4" /> Open email draft</Button>
        </div>
      </div>
    </Modal>
  );
}
