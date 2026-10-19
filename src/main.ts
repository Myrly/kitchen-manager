// import './styles.css';
import { startIconWatcher } from './core/icons';

async function bootstrap() {
  try {
    const { db } = await import('./services/database/db.service');
    await db.init();
    await import('./app.component');
    document.body.innerHTML = '<app-root></app-root>';
    startIconWatcher();
  } catch (e) {
    console.error('BOOTSTRAP FAILED:', e);
    await import('./ui/core/no-db.component');
    document.body.innerHTML = '<nodb-error></nodb-error>';
    startIconWatcher();
  }
}

bootstrap();
