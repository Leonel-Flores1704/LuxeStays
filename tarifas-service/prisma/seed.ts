import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const tenantId=Number(process.env.SEED_HOTEL_ID);
  if (!Number.isSafeInteger(tenantId)||tenantId<=0) throw Error('Indica el hotel de destino mediante SEED_HOTEL_ID');
  console.log('--- Iniciando Sembrado de Tarifas, Temporadas y Cupones ---');

  // 1. Temporadas de ejemplo
  const temporadas = [
    {
      nombre: 'Temporada Alta - Fin de Año y Navidad',
      descripcion: 'Alta demanda decembrina y año nuevo con tarifa premium',
      fechaInicio: new Date('2026-12-15T00:00:00Z'),
      fechaFin: new Date('2027-01-10T23:59:59Z'),
      multiplicador: 1.35,
      prioridad: 3,
      activa: true
    },
    {
      nombre: 'Semana Santa y Pascua',
      descripcion: 'Vacaciones de primavera con alta afluencia',
      fechaInicio: new Date('2027-03-20T00:00:00Z'),
      fechaFin: new Date('2027-04-05T23:59:59Z'),
      multiplicador: 1.30,
      prioridad: 2,
      activa: true
    },
    {
      nombre: 'Temporada de Verano',
      descripcion: 'Vacaciones escolares de verano',
      fechaInicio: new Date('2027-06-15T00:00:00Z'),
      fechaFin: new Date('2027-08-20T23:59:59Z'),
      multiplicador: 1.20,
      prioridad: 1,
      activa: true
    }
  ];

  for (const t of temporadas) {
    const existe = await prisma.temporada.findFirst({
      where: { tenantId,nombre: t.nombre }
    });
    if (!existe) {
      await prisma.temporada.create({ data: {tenantId,...t} });
      console.log(`+ Temporada creada: ${t.nombre} (x${t.multiplicador})`);
    }
  }

  // 2. Cupones de descuento
  const cupones = [
    {
      codigo: 'HOTEL10',
      descripcion: '10% de descuento en el hospedaje',
      tipo: 'PORCENTAJE',
      valor: 10.00,
      descuentoMaximo: 1000.00,
      montoMinimo: 0.00,
      usosMaximos: 500,
      usosActuales: 0,
      fechaInicio: new Date('2026-01-01T00:00:00Z'),
      fechaVencimiento: new Date('2027-12-31T23:59:59Z'),
      activo: true
    },
    {
      codigo: 'VERANO20',
      descripcion: '20% de descuento en reservaciones mayores a $1,500 MXN',
      tipo: 'PORCENTAJE',
      valor: 20.00,
      descuentoMaximo: 2500.00,
      montoMinimo: 1500.00,
      usosMaximos: 200,
      usosActuales: 0,
      fechaInicio: new Date('2026-01-01T00:00:00Z'),
      fechaVencimiento: new Date('2027-12-31T23:59:59Z'),
      activo: true
    },
    {
      codigo: 'BIENVENIDA200',
      descripcion: '$200 MXN de descuento de bienvenida en compras mínimas de $800 MXN',
      tipo: 'MONTO_FIJO',
      valor: 200.00,
      descuentoMaximo: 200.00,
      montoMinimo: 800.00,
      usosMaximos: 1000,
      usosActuales: 0,
      fechaInicio: new Date('2026-01-01T00:00:00Z'),
      fechaVencimiento: new Date('2027-12-31T23:59:59Z'),
      activo: true
    }
  ];

  for (const c of cupones) {
    const existe = await prisma.cupon.findFirst({
      where: { tenantId,codigo: c.codigo }
    });
    if (!existe) {
      await prisma.cupon.create({ data: {tenantId,...c} });
      console.log(`+ Cupón creado: ${c.codigo} (${c.tipo === 'PORCENTAJE' ? c.valor + '%' : '$' + c.valor + ' MXN'})`);
    }
  }

  console.log('--- Sembrado de Tarifas completado con éxito ---');
}

main()
  .catch((e) => {
    console.error('Error al sembrar:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
