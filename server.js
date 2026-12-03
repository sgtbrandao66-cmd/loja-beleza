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

// ROTA: Criar preferência de pagamento (Checkout Pro - Cartão/PIX/Boleto)
app.post('/api/criar-preferencia', async (req, res) => {
  try {
    const { orderId, amount, customerName, customerEmail, items } = req.body;
    
    console.log('Recebendo Checkout Pro:', { orderId, amount, itemsCount: items?.length });
    
    if (!MP_ACCESS_TOKEN) {
      return res.status(500).json({ error: 'Token não configurado' });
    }
    
    // Monta os itens para o Mercado Pago
    const mpItems = (items || []).map(item => ({
      title: item.title || item.name || 'Produto',
      quantity: item.quantity || 1,
      unit_price: parseFloat(item.unit_price || item.price || 0),
      currency_id: 'BRL'
    }));
    
    if (mpItems.length === 0) {
      mpItems.push({
        title: 'Pedido ' + orderId,
        quantity: 1,
        unit_price: parseFloat(amount),
        currency_id: 'BRL'
      });
    }
    
    console.log('Itens enviados ao MP:', JSON.stringify(mpItems));
    
    const baseUrl = req.headers.origin || 'https://loja-beleza-te2a.onrender.com';
    
    // CORREÇÃO: Adiciona payer com email obrigatório para permitir pagamento sem conta
    const response = await axios.post(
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
        statement_descriptor: 'STUDIO RAYCE GOMES',
        // CORREÇÃO: Permite pagamento sem conta MP
        payment_methods: {
          excluded_payment_types: [],
          installments: 12
        },
        // CORREÇÃO: Não exige login prévio
        additional_info: {
          shopper: {
            first_name: customerName || 'Cliente',
            email: customerEmail || 'cliente@loja.com'
          }
        }
      },
      {
        headers: {
          'Authorization': 'Bearer ' + MP_ACCESS_TOKEN,
          'Content-Type': 'application/json'
        }
      }
    );
    
    const preference = response.data;
    console.log('Preferência criada:', preference.id);
    
    res.json({
      success: true,
      preferenceId: preference.id,
      initPoint: preference.init_point,
      sandboxInitPoint: preference.sandbox_init_point,
      orderId: orderId
    });
  } catch (error) {
    console.error('Erro ao criar preferência:', error.response?.data || error.message);
    res.status(500).json({
      error: 'Erro ao criar pagamento',
      details: error.response?.data?.message || error.message
    });
  }
});
    
    console.log('Itens enviados ao MP:', JSON.stringify(mpItems));
    
    const baseUrl = req.headers.origin || 'https://loja-beleza-te2a.onrender.com';
    
    const response = await axios.post(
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
    
    const preference = response.data;
    console.log('Preferência criada:', preference.id);
    
    res.json({
      success: true,
      preferenceId: preference.id,
      initPoint: preference.init_point,
      sandboxInitPoint: preference.sandbox_init_point,
      orderId: orderId
    });
  } catch (error) {
    console.error('Erro ao criar preferência:', error.response?.data || error.message);
    res.status(500).json({
      error: 'Erro ao criar pagamento',
      details: error.response?.data?.message || error.message
    });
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
