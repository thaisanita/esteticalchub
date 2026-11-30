/**
 * Interruptor do "Tráfego pago": enquanto não estiver a funcionar de verdade
 * (falta a tabela nova, a função meta-ads-insights publicada e o token da Meta),
 * fica escondido do menu, das Configurações e o endereço /trafego-pago manda
 * para a agenda. O código continua todo cá — para reativar, troca para `true`.
 */
export const TRAFEGO_PAGO_ATIVO = false;
