import { Module } from '@nestjs/common';
import { ConsultantsModule } from '../consultants/consultants.module.ts';
import { ServicesModule } from '../services/services.module.ts';
import { DirectoryController } from './directory.controller.ts';
import { DirectoryRepository } from './directory.repository.ts';
import { DirectoryService } from './directory.service.ts';
import { FavouritesController } from './favourites.controller.ts';
import { FavouritesRepository } from './favourites.repository.ts';
import { FavouritesService } from './favourites.service.ts';
import { MyProfileController } from './my-profile.controller.ts';
import { SearchRepository } from './search.repository.ts';

@Module({
  imports: [ConsultantsModule, ServicesModule],
  controllers: [MyProfileController, FavouritesController, DirectoryController],
  providers: [
    DirectoryService,
    DirectoryRepository,
    SearchRepository,
    FavouritesService,
    FavouritesRepository,
  ],
  exports: [DirectoryService],
})
export class DirectoryModule {}
