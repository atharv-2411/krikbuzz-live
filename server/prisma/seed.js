import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { prisma, disconnectDatabase } from '../src/config/db.js';
import { hashPassword, SAFE_USER_SELECT } from '../src/services/authService.js';

function getAdminSeedConfig() {
  const name = (process.env.ADMIN_NAME || 'Krikbuzz Admin').trim();
  const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || '';

  if (!email) {
    throw new Error('ADMIN_EMAIL environment variable is required to seed the admin account');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('ADMIN_EMAIL must be a valid email address');
  }
  if (!password || password.length < 8) {
    throw new Error(
      'ADMIN_PASSWORD environment variable is required and must be at least 8 characters long'
    );
  }
  if (name.length < 2 || name.length > 80) {
    throw new Error('ADMIN_NAME must be between 2 and 80 characters long');
  }

  return { name, email, password };
}

export async function seedAdmin(db = prisma) {
  const { name, email, password } = getAdminSeedConfig();
  const passwordHash = await hashPassword(password);

  const admin = await db.user.upsert({
    where: { email },
    update: {
      name,
      passwordHash,
      role: 'ADMIN',
    },
    create: {
      name,
      email,
      passwordHash,
      role: 'ADMIN',
    },
    select: SAFE_USER_SELECT,
  });

  return admin;
}

const isDirectExecution =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  seedAdmin()
    .then((admin) => {
      console.log(`Seeded admin account: ${admin.email} (role=${admin.role})`);
    })
    .catch((err) => {
      console.error('Admin seed failed:', err.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      await disconnectDatabase().catch(() => {});
    });
}
