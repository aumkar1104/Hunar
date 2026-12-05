export function verifyTestPayment({ outcome = 'succeeded', gatewayPaymentId }) {
  const succeeded = outcome === 'succeeded';
  return {
    status: succeeded ? 'succeeded' : 'failed',
    is_test_mode: true,
    raw_payload: {
      adapter: 'paymentMock',
      mode: 'test',
      outcome,
      gateway_payment_id: gatewayPaymentId,
      verified: succeeded,
    },
  };
}
