// import './styles.css';
import { startIconWatcher } from './core/icons';

async function bootstrap() {
  try {
    const { db } = await import('./services/db.service');
    await db.init();
    await import('./app.component');
    document.body.innerHTML = '<app-root></app-root>';
    startIconWatcher();
  } catch (e) {
    console.error('BOOTSTRAP FAILED:', e);
    document.body.innerHTML = `
      <div class="flex justify-center align-middle bg-red-600 rounded-2xl h-full">
        <p>${(e as Error).message}</p>
      </div>
    `;
  }
}

bootstrap();
