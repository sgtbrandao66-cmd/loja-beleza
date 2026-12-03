const express = require('express');
const cors = require('cors');
const axios = require('axios');
require('dotenv').config();

var app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('.', { index: 'index.html' }));

var MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN;
console.log('MP Token:', MP_ACCESS_TOKEN ? 'OK (' + MP_ACCESS_TOKEN.substring(0, 10) + '...)' : 'FALTANDO');

app.get('/', function(req, res) {
  res.json({ status: 'online' });
});

app.post('/api/criar-pix', async function(req, res) {
  try {
    var orderId = req.body.orderId;
    var amount = req.body.amount;
    var customerName = req.body.customerName;
    var customerEmail = req.body.customerEmail;
    console.log('PIX:', orderId, amount);
    if (!MP_ACCESS_TOKEN) return res.status(500).json({ error: 'Token faltando' });
    if (!orderId || !amount) return res.status(400).json({ error: 'Dados incompletos' });
    var emailValido = (customerEmail && customerEmail.includes('@')) ? customerEmail : 'pagamento@loja.com';
    var idempotencyKey = 'pix-' + orderId + '-' + Date.now();
    var response = await axios.post('https://api.mercadopago.com/v1/payments', {
      transaction_amount: parseFloat(amount),
      description: 'Pedido ' + orderId,
      payment_method_id: 'pix',
      payer: { email: emailValido, first_name: customerName || 'Cliente' },
      external_reference: orderId
    }, {
      headers: { 'Authorization': 'Bearer ' + MP_ACCESS_TOKEN, 'Content-Type': 'application/json', 'X-Idempotency-Key': idempotencyKey }
    });
    var p = response.data;
    console.log('PIX criado:', p.id);
    res.json({
      success: true, paymentId: p.id, status: p.status,
      qrCodeBase64: p.point_of_interaction && p.point_of_interaction.transaction_data ? p.point_of_interaction.transaction_data.qr_code_base64 : null,
      qrCode: p.point_of_interaction && p.point_of_interaction.transaction_data ? p.point_of_interaction.transaction_data.qr_code : null
    });
  } catch (error) {
    console.error('Erro PIX:', error.response ? error.response.data : error.message);
    res.status(500).json({ error: 'Erro ao gerar PIX', details: error.response && error.response.data ? error.response.data.message : error.message });
  }
});

app.post('/api/card-token', async function(req, res) {
  try {
    var cardNumber = req.body.cardNumber;
    var expirationMonth = req.body.expirationMonth;
    var expirationYear = req.body.expirationYear;
    var securityCode = req.body.securityCode;
    var cardholderName = req.body.cardholderName;
    console.log('Token:', cardNumber ? cardNumber.substring(0,6) : 'vazio', expirationMonth, expirationYear);
    if (!MP_ACCESS_TOKEN) return res.status(500).json({ error: 'Token faltando' });
    var fullYear = parseInt(expirationYear);
    if (fullYear < 100) fullYear = 2000 + fullYear;
    var response = await axios.post('https://api.mercadopago.com/v1/card_tokens', {
      card_number: cardNumber.replace(/\s/g, ''),
      expiration_month: parseInt(expirationMonth),
      expiration_year: fullYear,
      security_code: securityCode,
      cardholder: { name: cardholderName }
    }, {
      headers: { 'Authorization': 'Bearer ' + MP_ACCESS_TOKEN, 'Content-Type': 'application/json' }
    });
    console.log('Token criado:', response.data.id);
    res.json({ id: response.data.id, status: response.data.status });
  } catch (error) {
    console.error('Erro token:', error.response ? error.response.data : error.message);
    res.status(500).json({ error: 'Erro ao validar cartao', details: error.response && error.response.data ? error.response.data.message : error.message });
  }
});

app.post('/api/criar-pagamento-cartao', async function(req, res) {
  try {
    var orderId = req.body.orderId;
    var rawAmount = req.body.amount;
    var customerName = req.body.customerName;
    var customerEmail = req.body.customerEmail;
    var customerDoc = req.body.customerDoc || '';
    var token = req.body.token;
    var installments = parseInt(req.body.installments) || 1;
    console.log('Cartao:', orderId, 'amount_raw:', rawAmount, typeof rawAmount);
    if (!MP_ACCESS_TOKEN) return res.status(500).json({ error: 'Token faltando' });
    if (!token) return res.status(400).json({ error: 'Token faltando' });
    var amount = parseFloat(rawAmount);
    if (isNaN(amount) || amount <= 0) {
      console.error('Valor invalido:', rawAmount);
      return res.status(400).json({ error: 'Valor invalido: ' + rawAmount });
    }
    amount = Math.round(amount * 100) / 100;
    console.log('Amount convertido:', amount);
    var tokenInfo = await axios.get('https://api.mercadopago.com/v1/card_tokens/' + token, {
      headers: { 'Authorization': 'Bearer ' + MP_ACCESS_TOKEN }
    });
    var paymentMethodId = tokenInfo.data.payment_method_id;
    console.log('Payment method:', paymentMethodId);
    var idempotencyKey = 'card-' + orderId + '-' + Date.now();
    
    // Monta o payer com CPF se fornecido
    var payerData = { 
      email: customerEmail || 'cliente@loja.com', 
      first_name: customerName || 'Cliente' 
    };
    if (customerDoc && customerDoc.length >= 11) {
      payerData.identification = {
        type: 'CPF',
        number: customerDoc.replace(/\D/g, '')
      };
    }
    
    var response = await axios.post('https://api.mercadopago.com/v1/payments', {
      transaction_amount: amount,
      token: token,
      description: 'Pedido ' + orderId,
      payment_method_id: paymentMethodId,
      installments: installments,
      payer: payerData,
      external_reference: orderId,
      notification_url: req.protocol + '://' + req.get('host') + '/api/webhook'
    }, {
      headers: { 'Authorization': 'Bearer ' + MP_ACCESS_TOKEN, 'Content-Type': 'application/json', 'X-Idempotency-Key': idempotencyKey }
    });
    var p = response.data;
    console.log('Pagamento:', p.id, p.status);
    res.json({ success: true, paymentId: p.id, status: p.status, detail: p.status_detail, message: p.message });
  } catch (error) {
    console.error('Erro Cartao:', error.response ? error.response.data : error.message);
    var errMsg = 'Erro ao processar cartao';
    if (error.response && error.response.data) {
      if (error.response.data.message) errMsg = error.response.data.message;
      else if (error.response.data.cause && error.response.data.cause[0]) errMsg = error.response.data.cause[0].description;
    }
    res.status(500).json({ error: 'Erro ao processar cartao', details: errMsg });
  }
});

app.post('/api/webhook', async function(req, res) {
  try {
    var data = req.body.data;
    var type = req.body.type;
    if (type === 'payment') {
      var paymentId = data.id;
      var response = await axios.get('https://api.mercadopago.com/v1/payments/' + paymentId, {
        headers: { 'Authorization': 'Bearer ' + MP_ACCESS_TOKEN }
      });
      var p = response.data;
      console.log('Webhook:', p.id, p.status, p.external_reference);
    }
    res.status(200).send('OK');
  } catch (error) {
    res.status(200).send('OK');
  }
});

app.get('/api/status/:orderId', async function(req, res) {
  try {
    var response = await axios.get('https://api.mercadopago.com/v1/payments/search', {
      headers: { 'Authorization': 'Bearer ' + MP_ACCESS_TOKEN },
      params: { external_reference: req.params.orderId }
    });
    var payments = response.data.results;
    if (payments.length === 0) return res.json({ status: 'not_found' });
    var last = payments[payments.length - 1];
    res.json({ orderId: req.params.orderId, status: last.status, paymentMethod: last.payment_method_id });
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

var PORT = process.env.PORT || 3000;
app.listen(PORT, function() { console.log('Servidor na porta ' + PORT); });
