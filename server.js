const express = require('express');
const cors = require('cors');
const axios = require('axios');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('.', { index: 'index.html' }));

const MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN;

console.log('Token MP configurado:', MP_ACCESS_TOKEN ? 'SIM ✅' : 'NÃO ❌');

app.get('/', (req, res) => {
  res.json({ status: 'online', message: 'Servidor da Loja funcionando!' });
});

// ROTA: Criar pagamento PIX
app.post('/api/criar-pix', async (req, res) => {
  try {
    const { orderId, amount, customerName, customerEmail, description } = req.body;

    console.log('Recebendo requisição PIX:', { orderId, amount, customerName });

    if (!MP_ACCESS_TOKEN) {
      console.error('Token MP não configurado!');
      return res.status(500).json({ error: 'Token não configurado' });
    }
    
    const amountNum = parseFloat(amount);
    if (!amountNum || amountNum <= 0) {
      console.error('Valor inválido:', amount);
      return res.status(400).json({ error: 'Valor inválido: ' + amount });
    }

    console.log(`Criando PIX para pedido ${orderId} - Valor: R$ ${amountNum}`);

    const emailValido = (customerEmail && customerEmail.includes('@') && customerEmail.includes('.')) 
      ? customerEmail 
      : 'pagamento@bellabruma.com';

    const response = await axios.post(
      'https://api.mercadopago.com/v1/payments',
      {
        transaction_amount: amountNum,
        description: description || `Pedido ${orderId}`,
        payment_method_id: 'pix',
        payer: {
          email: emailValido,
          first_name: customerName || 'Cliente',
        },
        external_reference: orderId,
      },
      {
        headers: {
          'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
          'Content-Type': 'application/json',
          'X-Idempotency-Key': orderId
        }
      }
    );

    const payment = response.data;
    console.log('PIX criado com sucesso:', payment.id);

    res.json({
      success: true,
      paymentId: payment.id,
      status: payment.status,
      qrCodeBase64: payment.point_of_interaction?.transaction_data?.qr_code_base64,
      qrCode: payment.point_of_interaction?.transaction_data?.qr_code,
      externalReference: orderId
    });

  } catch (error) {
    console.error('Erro ao criar PIX:', error.response?.data || error.message);
    res.status(500).json({
      error: 'Erro ao gerar PIX',
      details: error.response?.data?.message || error.message
    });
  }
});

// ROTA: Criar preferência de pagamento (Checkout Pro)
app.post('/api/criar-preferencia', async (req, res) => {
  try {
    const { orderId, amount, customerName, customerEmail, items } = req.body;

    console.log('Recebendo requisição Checkout Pro:', { orderId, amount, itemsCount: items?.length });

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

    // Se não tiver itens detalhados, cria um item genérico
    if (mpItems.length === 0) {
      mpItems.push({
        title: `Pedido ${orderId}`,
        quantity: 1,
        unit_price: parseFloat(amount),
        currency_id: 'BRL'
      });
    }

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
          success: `${baseUrl}/index.html?status=approved&order_id=${orderId}`,
          failure: `${baseUrl}/index.html?status=failure&order_id=${orderId}`,
          pending: `${baseUrl}/index.html?status=pending&order_id=${orderId}`
        },
        auto_return: 'approved',
        notification_url: `${req.protocol}://${req.get('host')}/api/webhook`,
        statement_descriptor: 'STUDIO RAYCE GOMES'
      },
      {
        headers: {
          'Authorization': `Bearer ${MP_ACCESS_TOKEN}`,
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
      console.log(`Webhook recebido: pagamento ${paymentId}`);
      
      const response = await axios.get(
        `https://api.mercadopago.com/v1/payments/${paymentId}`,
        { headers: { 'Authorization': `Bearer ${MP_ACCESS_TOKEN}` } }
      );
      
      const payment = response.data;
      console.log(`Pagamento ${paymentId} - Status: ${payment.status} - Pedido: ${payment.external_reference}`);
    }
    
    res.status(200).send('OK');
  } catch (error) {
    console.error('Erro no webhook:', error.message);
    res.status(200).send('OK');
  }
});

// ROTA: Consultar status
app.get('/api/status/:orderId', async (req, res) => {
  try {
    const { orderId } = req.params;

    const response = await axios.get(
      'https://api.mercadopago.com/v1/payments/search',
      {
        headers: { 'Authorization': `Bearer ${MP_ACCESS_TOKEN}` },
        params: { external_reference: orderId }
      }
    );

    const payments = response.data.results;

    if (payments.length === 0) {
      return res.json({ status: 'not_found', message: 'Pedido não encontrado' });
    }

    const lastPayment = payments[payments.length - 1];

    res.json({
      orderId: orderId,
      status: lastPayment.status,
      amount: lastPayment.transaction_amount,
      paymentId: lastPayment.id,
      paymentMethod: lastPayment.payment_method_id
    });

  } catch (error) {
    console.error('Erro ao consultar status:', error.message);
    res.status(500).json({ error: 'Erro ao consultar status' });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Servidor rodando na porta ${PORT}`);
});
