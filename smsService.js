const axios = require('axios');

async function sendSMS(phoneNumber, message) {
  const apiKey = process.env.PARSGREEN_API_KEY;
  const from = process.env.PARSGREEN_FROM;

  const url = `https://sms.parsgreen.ir/UrlService/sendSMS.ashx?from=${from}&to=${phoneNumber}&text=${encodeURIComponent(message)}&signature=${apiKey}`;

  try {
    const response = await axios.get(url);
    console.log('پاسخ پارس گرین:', response.data);
    return { success: true, data: response.data };
  } catch (error) {
    console.error('خطا در ارسال پیامک:', error.message);
    return { success: false, error: error.message };
  }
}

module.exports = { sendSMS };
