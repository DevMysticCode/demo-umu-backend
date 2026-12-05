import {
  Body,
  Controller,
  createParamDecorator,
  ExecutionContext,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/jwt.guard';
import { CreateServiceOrderDto } from './dto/create-service-order.dto';
import { ServiceOrdersService } from './service-orders.service';
import { SEARCHES_CATALOGUE, SURVEYS_CATALOGUE } from './service-order-catalogue';

// Mirrors the `@Req() req: any` + `req.user.id` pattern used elsewhere in
// this backend (e.g. payment.controller.ts), as a parameter decorator so
// each handler below stays a one-liner.
const CurrentUserId = createParamDecorator(
  (_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().user.id,
);

@ApiTags('service-orders')
@Controller('service-orders')
@ApiBearerAuth('access-token')
@UseGuards(JwtAuthGuard)
export class ServiceOrdersController {
  constructor(private readonly service: ServiceOrdersService) {}

  @Get('catalogue')
  @ApiOperation({ summary: 'Searches/surveys catalogue (what each item is + how to get it yourself)' })
  getCatalogue() {
    return { searches: SEARCHES_CATALOGUE, surveys: SURVEYS_CATALOGUE };
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post()
  @ApiOperation({ summary: 'Ask UMovingU to arrange a search/survey - no payment, emails ops + a confirmation to the customer' })
  create(@Body() dto: CreateServiceOrderDto, @CurrentUserId() userId: string) {
    return this.service.createOrder(userId, dto);
  }

  @Get('my')
  @ApiOperation({ summary: "The current user's search/survey orders, most recent first" })
  listMy(@CurrentUserId() userId: string) {
    return this.service.listMyOrders(userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'A single order (must belong to the current user)' })
  getOne(@Param('id') id: string, @CurrentUserId() userId: string) {
    return this.service.getOrder(userId, id);
  }
}
