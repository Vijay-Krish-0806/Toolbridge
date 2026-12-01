/**
 * Feature module: inventory.
 */
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MODEL } from '../domain/models.js';
import { InventoryCommandsService } from './inventory-commands.service.js';
import { InventoryController } from './inventory.controller.js';
import { InventoryService } from './inventory.service.js';

/** Inventory routes and services. */
@Module({
  imports: [MongooseModule.forFeature([MODEL.Inventory, MODEL.Product])],
  controllers: [InventoryController],
  providers: [InventoryService, InventoryCommandsService],
})
export class InventoryModule {}
