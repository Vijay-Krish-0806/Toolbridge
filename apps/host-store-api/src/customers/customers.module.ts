/**
 * Feature module: customers.
 */
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MODEL } from '../domain/models.js';
import { OrdersModule } from '../orders/orders.module.js';
import { CustomerCommandsService } from './customer-commands.service.js';
import { CustomersController } from './customers.controller.js';
import { CustomersService } from './customers.service.js';

/** Customer routes and services. */
@Module({
  imports: [MongooseModule.forFeature([MODEL.Customer]), OrdersModule],
  controllers: [CustomersController],
  providers: [CustomersService, CustomerCommandsService],
})
export class CustomersModule {}
