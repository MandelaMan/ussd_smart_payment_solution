const path = require("path");
const {
  loadPublicInvoicePay,
  promptPublicInvoicePay,
} = require("../services/invoiceStkPayLink");
const { maskMpesaPhone } = require("../utils/mpesaPhone");

function publicPayResult(result) {
  if (!result || typeof result !== "object") return result;
  const payment = result.payment
    ? { ...result.payment, phone: maskMpesaPhone(result.payment.phone) }
    : result.payment;
  const prompt = result.prompt
    ? { ...result.prompt, phone: maskMpesaPhone(result.prompt.phone) }
    : result.prompt;
  return { ...result, payment, prompt };
}

function sendPayPage(_req, res) {
  res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
  return res.sendFile(path.join(__dirname, "../../public/pay/mpesa.html"));
}

async function getPublicInvoicePay(req, res, next) {
  try {
    const loaded = await loadPublicInvoicePay(req.params.token);
    return res.json({
      invoiceNumber: loaded.invoiceNumber,
      balanceDue: loaded.balanceDue,
      phone: loaded.phone ? maskMpesaPhone(loaded.phone) : null,
      canPrompt: loaded.canPrompt,
      testOverride: loaded.testOverride,
      message: loaded.message,
    });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
}

async function postPublicInvoicePay(req, res, next) {
  try {
    const result = await promptPublicInvoicePay(req.params.token, req.body?.phone);
    return res.json(publicPayResult(result));
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
}

module.exports = {
  sendPayPage,
  getPublicInvoicePay,
  postPublicInvoicePay,
};
