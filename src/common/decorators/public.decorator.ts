import { SetMetadata } from '@nestjs/common';

export const PUBLIC_KEY = 'public';

/** Every route needs a login unless it is marked @Public(). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);
