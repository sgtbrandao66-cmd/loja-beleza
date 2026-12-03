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
    const orderId = req.body.orderId;
    const amount = req.body.amount;
    const customerName = req.body.customerName;
    const customerEmail = req.body.customerEmail;
    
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

// ROTA: Criar preferência de pagamento (Checkout Pro)
app.post('/api/criar-preferencia', async function(req, res) {
  try {
    var orderId = req.body.orderId;
    var amount = req.body.amount;
    var customerName = req.body.customerName;
    var customerEmail = req.body.customerEmail;
    var items = req.body.items;
    
    console.log('Recebendo Checkout Pro:', { orderId: orderId, amount: amount });
    
    if (!MP_ACCESS_TOKEN) {
      return res.status(500).json({ error: 'Token não configurado' });
    }
    
    // Monta os itens para o Mercado Pago
    var mpItems = [];
    if (items && items.length > 0) {
      for (var i = 0; i < items.length; i++) {
        mpItems.push({
          title: items[i].title || items[i].name || 'Produto',
          quantity: items[i].quantity || 1,
          unit_price: parseFloat(items[i].unit_price || items[i].price || 0),
          currency_id: 'BRL'
        });
      }
    }
    
    if (mpItems.length === 0) {
      mpItems.push({
        title: 'Pedido ' + orderId,
        quantity: 1,
        unit_price: parseFloat(amount),
        currency_id: 'BRL'
      });
    }
    
    var baseUrl = req.headers.origin || 'https://loja-beleza-te2a.onrender.com';
    
    var response = await axios.post(
      'https://api.mercadopago.com/checkout/preferences',
      {
        items: mpItems,
        payer: {
          name: customerName || 'Cliente',
          email: customerEmail || 'cliente@loja.com'
        },
        external_reference: orderId,
        back_urls: {
          success: baseUrl + '/index.html?status=approved&order_id=' + orderId,
          failure: baseUrl + '/index.html?status=failure&order_id=' + orderId,
          pending: baseUrl + '/index.html?status=pending&order_id=' + orderId
        },
        auto_return: 'approved',
        notification_url: req.protocol + '://' + req.get('host') + '/api/webhook',
        statement_descriptor: 'STUDIO RAYCE GOMES'
      },
      {
        headers: {
          'Authorization': 'Bearer ' + MP_ACCESS_TOKEN,
          'Content-Type': 'application/json'
        }
      }
    );
    
    var preference = response.data;
    console.log('Preferência criada:', preference.id);
    
    res.json({
      success: true,
      preferenceId: preference.id,
      initPoint: preference.init_point,
      sandboxInitPoint: preference.sandbox_init_point,
      orderId: orderId
    });
  } catch (error) {
    console.error('Erro ao criar preferência:', error.response ? error.response.data : error.message);
    res.status(500).json({
      error: 'Erro ao criar pagamento',
      details: error.response && error.response.data ? error.response.data.message : error.message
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
      console.log('Webhook:', p.id, 'Status:', p.status);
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
