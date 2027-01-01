import { IsInt, IsOptional, IsString } from 'class-validator';

export class CreateOrder {
  @IsString()
  sku!: string;

  @IsInt()
  quantity!: number;

  @IsOptional()
  @IsString()
  coupon!: string;
}

export interface Refund {
  orderId: string;
  reason: string;
}
