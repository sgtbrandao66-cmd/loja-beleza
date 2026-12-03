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

app.get('/', (req, res) => {
  res.json({ status: 'online', message: 'Servidor funcionando!' });
});

// ROTA: Criar pagamento PIX
app.post('/api/criar-pix', async (req, res) => {
  try {
    const { orderId, amount, customerName, customerEmail } = req.body;
    
    console.log('Recebendo PIX:', { orderId, amount, customerName });
    
    if (!MP_ACCESS_TOKEN) {
      console.error('Token MP não configurado!');
      return res.status(500).json({ error: 'Token não configurado' });
    }
    
    if (!orderId || !amount) {
      console.error('Dados faltando:', { orderId, amount });
      return res.status(400).json({ error: 'Dados incompletos' });
    }
    
    const emailValido = (customerEmail && customerEmail.includes('@')) ? customerEmail : 'pagamento@loja.com';
    
    // CORREÇÃO: Gerar idempotency key válido
    const idempotencyKey = 'pix-' + orderId + '-' + Date.now();
    
    console.log('Enviando para MP com idempotency:', idempotencyKey);
    
    const response = await axios.post('https://api.mercadopago.com/v1/payments', {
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
    
    const p = response.data;
    console.log('PIX criado:', p.id, 'Status:', p.status);
    
    res.json({
      success: true, 
      paymentId: p.id, 
      status: p.status,
      qrCodeBase64: p.point_of_interaction?.transaction_data?.qr_code_base64,
      qrCode: p.point_of_interaction?.transaction_data?.qr_code
    });
  } catch (error) {
    console.error('Erro PIX:', error.response?.data || error.message);
    res.status(500).json({ 
      error: 'Erro ao gerar PIX', 
      details: error.response?.data?.message || error.message 
    });
  }
});

// ROTA: Criar pagamento com CARTÃO
app.post('/api/criar-pagamento-cartao', async (req, res) => {
  try {
    const { orderId, amount, customerName, customerEmail, token, installments, paymentTypeId } = req.body;
    
    console.log('Cartão:', { orderId, amount, paymentTypeId, installments });
    
    if (!MP_ACCESS_TOKEN) return res.status(500).json({ error: 'Token faltando' });
    if (!token) return res.status(400).json({ error: 'Token do cartão faltando' });
    
    const idempotencyKey = 'card-' + orderId + '-' + Date.now();
    
    const response = await axios.post('https://api.mercadopago.com/v1/payments', {
      transaction_amount: parseFloat(amount),
      token: token,
      description: 'Pedido ' + orderId,
      payment_method_id: paymentTypeId || 'credit_card',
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
    
    const p = response.data;
    console.log('Pagamento cartão:', p.id, 'Status:', p.status);
    
    res.json({
      success: true,
      paymentId: p.id,
      status: p.status,
      detail: p.status_detail,
      message: p.message
    });
  } catch (error) {
    console.error('Erro Cartão:', error.response?.data);
    res.status(500).json({ 
      error: 'Erro ao processar cartão', 
      details: error.response?.data?.message || error.response?.data?.cause?.[0]?.description 
    });
  }
});

// ROTA: Gerar token do cartão
app.post('/api/card-token', async (req, res) => {
  try {
    const { cardNumber, expirationMonth, expirationYear, securityCode, cardholderName } = req.body;
    
    console.log('Recebendo token:', { 
      cardNumber: cardNumber?.substring(0,6)+'...', 
      expirationMonth, 
      expirationYear, 
      securityCode 
    });
    
    // CORREÇÃO: Garantir que o ano tenha 4 dígitos
    let fullYear = parseInt(expirationYear);
    if (fullYear < 100) {
      fullYear = 2000 + fullYear;
    }
    
    console.log('Ano convertido:', fullYear);
    
    const response = await axios.post('https://api.mercadopago.com/v1/card_tokens', {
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
    console.error('Erro token:', error.response?.data);
    res.status(500).json({ error: 'Erro ao validar cartão', details: error.response?.data?.message });
  }
});

// ROTA: Webhook
app.post('/api/webhook', async (req, res) => {
  try {
    const { data, type } = req.body;
    if (type === 'payment') {
      const paymentId = data.id;
      const response = await axios.get('https://api.mercadopago.com/v1/payments/' + paymentId, {
        headers: { 'Authorization': 'Bearer ' + MP_ACCESS_TOKEN }
      });
      const p = response.data;
      console.log('Webhook:', p.id, 'Status:', p.status, 'Pedido:', p.external_reference);
    }
    res.status(200).send('OK');
  } catch (error) {
    res.status(200).send('OK');
  }
});

// ROTA: Consultar status
app.get('/api/status/:orderId', async (req, res) => {
  try {
    const response = await axios.get('https://api.mercadopago.com/v1/payments/search', {
      headers: { 'Authorization': 'Bearer ' + MP_ACCESS_TOKEN },
      params: { external_reference: req.params.orderId }
    });
    const payments = response.data.results;
    if (payments.length === 0) return res.json({ status: 'not_found' });
    const last = payments[payments.length - 1];
    res.json({ orderId: req.params.orderId, status: last.status, paymentMethod: last.payment_method_id });
  } catch (error) {
    res.status(500).json({ error: 'Erro' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('Servidor na porta ' + PORT));
