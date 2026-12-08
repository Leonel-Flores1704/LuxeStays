type Reservation = { estado:string; expiracionPago:Date };
export function paidReservationState(reservation:Reservation) {
  if (['CONFIRMADA','EN_CURSO'].includes(reservation.estado)) return 'paid';
  if (reservation.estado === 'APARTADA' && reservation.expiracionPago > new Date()) return 'awaiting_confirmation';
  return 'paid_requires_review';
}
