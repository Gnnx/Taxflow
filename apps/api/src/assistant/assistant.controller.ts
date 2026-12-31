import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { AssistantService } from './assistant.service';
import { CurrentPrincipal, Principal, Require } from '../rbac/request-context';

@Controller('v1')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Require('assistant:use')
  @Post('assistant/messages')
  async ask(@CurrentPrincipal() principal: Principal, @Body() body: Record<string, unknown>) {
    return this.assistant.ask(principal, {
      conversationId: body.conversationId ? String(body.conversationId) : undefined,
      message: String(body.message ?? ''),
    });
  }

  @Require('assistant:use')
  @Get('assistant/conversations')
  async conversations(@CurrentPrincipal() principal: Principal) {
    return { items: await this.assistant.conversations(principal) };
  }

  @Require('assistant:use')
  @Get('assistant/conversations/:id')
  async conversation(@CurrentPrincipal() principal: Principal, @Param('id') id: string) {
    return this.assistant.conversation(principal, id);
  }
}
