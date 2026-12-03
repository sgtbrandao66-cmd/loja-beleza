const express = require('express');
const cors = require('cors');
const axios = require('axios');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('.', { index: 'index.html' }));

const MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN;
console.log('MP Token:', MP_ACCESS_TOKEN ? '✅ Configurado (' + MP_ACCESS_TOKEN.substring(0, 10) + '...)' : '❌ Faltando');

app.get('/', function(req, res) {
  res.json({ status: 'online', message: 'Servidor funcionando!' });
});

// ROTA: Criar pagamento PIX
app.post('/api/criar-pix', async function(req, res) {
  try {
    var orderId = req.body.orderId;
    var amount = req.body.amount;
    var customerName = req.body.customerName;
    var customerEmail = req.body.customerEmail;
    
    console.log('Recebendo PIX:', { orderId: orderId, amount: amount });
    
    if (!MP_ACCESS_TOKEN) {
      return res.status(500).json({ error: 'Token não configurado' });
    }
    
    if (!orderId || !amount) {
      return res.status(400).json({ error: 'Dados incompletos' });
    }
    
    var emailValido = (customerEmail && customerEmail.includes('@')) ? customerEmail : 'pagamento@loja.com';
    var idempotencyKey = 'pix-' + orderId + '-' + Date.now();
    
    var response = await axios.post('https://api.mercadopago.com/v1/payments', {
      transaction_amount: parseFloat(amount),
      description: 'Pedido ' + orderId,
      payment_method_id: 'pix',
      payer: { 
        email: emailValido, 
        first_name: customerName || 'Cliente' 
      },
      external_reference: orderId
    }, {
      headers: { 
        'Authorization': 'Bearer ' + MP_ACCESS_TOKEN, 
        'Content-Type': 'application/json',
        'X-Idempotency-Key': idempotencyKey
      }
    });
    
    var p = response.data;
    console.log('PIX criado:', p.id);
    
    res.json({
      success: true, 
      paymentId: p.id, 
      status: p.status,
      qrCodeBase64: p.point_of_interaction && p.point_of_interaction.transaction_data ? p.point_of_interaction.transaction_data.qr_code_base64 : null,
      qrCode: p.point_of_interaction && p.point_of_interaction.transaction_data ? p.point_of_interaction.transaction_data.qr_code : null
    });
  } catch (error) {
    console.error('Erro PIX:', error.response ? error.response.data : error.message);
    res.status(500).json({ 
      error: 'Erro ao gerar PIX', 
      details: error.response && error.response.data ? error.response.data.message : error.message 
    });
  }
});

// ROTA: Gerar token do cartão
app.post('/api/card-token', async function(req, res) {
  try {
    var cardNumber = req.body.cardNumber;
    var expirationMonth = req.body.expirationMonth;
    var expirationYear = req.body.expirationYear;
    var securityCode = req.body.securityCode;
    var cardholderName = req.body.cardholderName;
    
    console.log('Gerando token:', { 
      cardNumber: cardNumber ? cardNumber.substring(0,6)+'...' : 'vazio',
      expirationMonth: expirationMonth,
      expirationYear: expirationYear,
      securityCode: securityCode ? '***' : 'vazio'
    });
    
    if (!MP_ACCESS_TOKEN) {
      return res.status(500).json({ error: 'Token não configurado' });
    }
    
    // Garantir ano com 4 dígitos
    var fullYear = parseInt(expirationYear);
    if (fullYear < 100) {
      fullYear = 2000 + fullYear;
    }
    
    var response = await axios.post('https://api.mercadopago.com/v1/card_tokens', {
      card_number: cardNumber.replace(/\s/g, ''),
      expiration_month: parseInt(expirationMonth),
      expiration_year: fullYear,
      security_code: securityCode,
      cardholder: { name: cardholderName }
    }, {
      headers: { 
        'Authorization': 'Bearer ' + MP_ACCESS_TOKEN, 
        'Content-Type': 'application/json' 
      }
    });
    
    console.log('Token criado:', response.data.id);
    res.json({ id: response.data.id, status: response.data.status });
  } catch (error) {
    console.error('Erro token:', error.response ? error.response.data : error.message);
    res.status(500).json({ 
      error: 'Erro ao validar cartão', 
      details: error.response && error.response.data ? error.response.data.message : error.message 
    });
  }
});

// ROTA: Criar pagamento com cartão
app.post('/api/criar-pagamento-cartao', async function(req, res) {
  try {
    var orderId = req.body.orderId;
    var amount = req.body.amount;
    var customerName = req.body.customerName;
    var customerEmail = req.body.customerEmail;
    var token = req.body.token;
    var installments = req.body.installments;
    
    console.log('Pagamento cartão:', { 
      orderId: orderId, 
      amount: amount,
      installments: installments 
    });
    
    if (!MP_ACCESS_TOKEN) {
      return res.status(500).json({ error: 'Token não configurado' });
    }
    
    if (!token) {
      return res.status(400).json({ error: 'Token do cartão faltando' });
    }
    
    // CORREÇÃO: Primeiro consultamos o token para saber o payment_method_id correto
    var tokenInfo = await axios.get('https://api.mercadopago.com/v1/card_tokens/' + token, {
      headers: { 'Authorization': 'Bearer ' + MP_ACCESS_TOKEN }
    });
    
    var paymentMethodId = tokenInfo.data.payment_method_id;
    console.log('Payment method ID do token:', paymentMethodId);
    
    var idempotencyKey = 'card-' + orderId + '-' + Date.now();
    
    var response = await axios.post('https://api.mercadopago.com/v1/payments', {
      transaction_amount: parseFloat(amount),
      token: token,
      description: 'Pedido ' + orderId,
      payment_method_id: paymentMethodId,
      installments: parseInt(installments) || 1,
      payer: { 
        email: customerEmail || 'cliente@loja.com',
        first_name: customerName || 'Cliente'
      },
      external_reference: orderId,
      notification_url: req.protocol + '://' + req.get('host') + '/api/webhook'
    }, {
      headers: { 
        'Authorization': 'Bearer ' + MP_ACCESS_TOKEN, 
        'Content-Type': 'application/json',
        'X-Idempotency-Key': idempotencyKey
      }
    });
    
    var p = response.data;
    console.log('Pagamento cartão:', p.id, 'Status:', p.status);
    
    res.json({
      success: true,
      paymentId: p.id,
      status: p.status,
      detail: p.status_detail,
      message: p.message
    });
  } catch (error) {
    console.error('Erro Cartão:', error.response ? error.response.data : error.message);
    res.status(500).json({ 
      error: 'Erro ao processar cartão', 
      details: error.response && error.response.data ? (error.response.data.message || (error.response.data.cause && error.response.data.cause[0] ? error.response.data.cause[0].description : '')) : error.message 
    });
  }
});
    
    var p = response.data;
    console.log('Pagamento cartão:', p.id, 'Status:', p.status);
    
    res.json({
      success: true,
      paymentId: p.id,
      status: p.status,
      detail: p.status_detail,
      message: p.message
    });
  } catch (error) {
    console.error('Erro Cartão:', error.response ? error.response.data : error.message);
    res.status(500).json({ 
      error: 'Erro ao processar cartão', 
      details: error.response && error.response.data ? (error.response.data.message || (error.response.data.cause && error.response.data.cause[0] ? error.response.data.cause[0].description : '')) : error.message 
    });
  }
});

// ROTA: Webhook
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
      console.log('Webhook:', p.id, 'Status:', p.status, 'Pedido:', p.external_reference);
    }
    res.status(200).send('OK');
  } catch (error) {
    res.status(200).send('OK');
  }
});

// ROTA: Consultar status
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
