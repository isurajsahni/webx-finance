import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { ownerOnly } from '../middleware/auth.js';
import { upload, DOCUMENT_TYPES } from '../middleware/upload.js';
import { multipartJson } from '../middleware/multipartJson.js';
import { idParams } from '../validators/common.js';
import { attachBody, paymentBody, voidBody, listPaymentsQuery } from '../validators/payments.js';
import * as c from '../controllers/paymentController.js';
import * as del from '../controllers/deleteController.js';

const r = Router();
r.get('/', validate({ query: listPaymentsQuery }), c.listPayments);
r.get('/:id', validate({ params: idParams }), c.getPayment);
r.get('/:id/receipt', validate({ params: idParams }), c.receiptPdf);
// JSON, or multipart with `data` (JSON) + optional `proof` file.
r.post('/', upload(DOCUMENT_TYPES).single('proof'), multipartJson, validate({ body: paymentBody }), c.create);
r.post('/:id/proof', validate({ params: idParams }), upload(DOCUMENT_TYPES).single('proof'), c.uploadProof);
r.post('/:id/attach', validate({ params: idParams, body: attachBody }), c.attach);
r.post('/:id/detach', ownerOnly, validate({ params: idParams }), c.detach);
r.post('/:id/void', ownerOnly, validate({ params: idParams, body: voidBody }), c.voidOne);
r.delete('/:id', ownerOnly, validate({ params: idParams }), del.payment);
export default r;
