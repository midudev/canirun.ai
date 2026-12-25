import { models } from '@/data/models';
import { renderHome } from './home';
import { renderModel } from './model';

// Keep the native image pipeline in Bun, separate from the Node-only Cloudflare plugin.
const output = new URL('../../public/og/', import.meta.url);
await Bun.write(new URL('home.jpg', output), await renderHome());

for (const model of models) {
  if (!/^[\w.-]+$/.test(model.id) || model.id === 'home') {
    throw new Error(`Invalid image name for ${model.id}`);
  }
  await Bun.write(new URL(`${model.id}.jpg`, output), await renderModel(model));
}
console.log(`Generated ${models.length + 1} Open Graph images`);
