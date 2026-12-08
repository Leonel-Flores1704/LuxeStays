// c:\xampp\htdocs\catalogo-service\prisma\seed.ts
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
    console.log('Iniciando el seeding de habitaciones...');

    // Usamos createMany para insertar múltiples registros de una vez
    const resultado = await prisma.habitacion.createMany({
        data: [
            { nombre: 'Suite Presidencial', descripcion: 'Cama King Size, Jacuzzi y Vista al Mar', precio: 2500.50, disponible: true },
            { nombre: 'Habitación Doble Estándar', descripcion: 'Dos camas matrimoniales, TV, Baño privado', precio: 800.00, disponible: true },
            { nombre: 'Suite Nupcial', descripcion: 'Decoración romántica, Cama King Size, Balcón', precio: 1800.00, disponible: true },
            { nombre: 'Habitación Sencilla', descripcion: 'Cama individual, ideal para viajeros de negocios', precio: 500.00, disponible: true },
            { nombre: 'Habitación Familiar', descripcion: 'Una cama King Size y dos individuales, espacio amplio', precio: 1200.00, disponible: true },
            { nombre: 'Penthouse', descripcion: 'El piso completo con terraza, alberca privada y cocina', precio: 5000.00, disponible: false },
            { nombre: 'Habitación Sencilla Económica', descripcion: 'Cama individual, sin vista', precio: 350.00, disponible: true },
            { nombre: 'Loft Moderno', descripcion: 'Diseño minimalista, cama Queen, vista a la ciudad', precio: 1500.00, disponible: true },
            { nombre: 'Habitación Doble Deluxe', descripcion: 'Dos camas Queen, Tina de hidromasaje, Minibar', precio: 1100.00, disponible: true },
            { nombre: 'Bungalow de Lujo', descripcion: 'Separado del edificio principal, acceso directo al jardín', precio: 2200.00, disponible: true },
        ],
        // skipDuplicates evitará que marque error si lo corres dos veces (opcional)
        skipDuplicates: true,
    });

    console.log(`¡Se han insertado ${resultado.count} habitaciones correctamente!`);
}

main()
    .catch((e) => {
        console.error(e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });