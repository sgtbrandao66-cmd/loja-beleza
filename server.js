const express = require('express');
const cors = require('cors');
const axios = require('axios');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('.', { index: 'index.html' }));
const MP_ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN;

app.get('/', (req, res) => {
  res.json({ status: 'online', message: 'Servidor da Loja funcionando!' });
});

app.post('/api/criar-pix', async (req, res) => {
  try {
    const { orderId, amount, customerName, customerEmail, description } = req.body;

    if (!MP_ACCESS_TOKEN) {
      return res.status(500).json({ error: 'Token não configurado' });
    }
    if (!amount || amount <= 0) {
      return res.status(400).json({ error: 'Valor inválido' });
    }

    console.log(`Criando PIX para pedido ${orderId} - Valor: R$ ${amount}`);

    const emailValido = (customerEmail && customerEmail.includes('@') && customerEmail.includes('.')) 
      ? customerEmail 
      : 'pagamento@bellabruma.com';

    const response = await axios.post(
      'https://api.mercadopago.com/v1/payments',
      {
        transaction_amount: Number(amount),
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

    res.json({
      success: true,
      paymentId: payment.id,
      status: payment.status,
      qrCodeBase64: payment.point_of_interaction.transaction_data.qr_code_base64,
      qrCode: payment.point_of_interaction.transaction_data.qr_code,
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
      paymentId: lastPayment.id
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
