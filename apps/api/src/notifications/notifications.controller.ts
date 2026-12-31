import { Controller, Get, Param, Post } from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { CurrentPrincipal, Principal } from '../rbac/request-context';

@Controller('v1')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('notifications')
  async list(@CurrentPrincipal() principal: Principal) {
    return { items: await this.notifications.list(principal) };
  }

  @Post('notifications/:id/read')
  async read(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.notifications.markRead(principal, id);
  }

  @Post('notifications/read-all')
  async readAll(@CurrentPrincipal() principal: Principal) {
    return this.notifications.markAllRead(principal);
  }
}
