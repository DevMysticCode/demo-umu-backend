import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

// The global ValidationPipe runs with `whitelist: true` (see support module's
// own comment on this) — every field here needs a decorator or it's silently
// stripped before the service sees it.
export class CreateServiceOrderDto {
  @ApiProperty({ description: 'Passport this order is placed from.' })
  @IsString()
  @MinLength(1)
  passportId: string;

  @ApiProperty({ enum: ['searches', 'surveys'] })
  @IsIn(['searches', 'surveys'])
  section: 'searches' | 'surveys';

  @ApiProperty({
    description: 'Catalogue item ids selected (see service-order-catalogue.ts).',
    type: [String],
  })
  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  itemIds: string[];

  @ApiProperty() @IsString() @MinLength(1) propertyAddress: string;
  @ApiProperty() @IsString() @MinLength(1) postcode: string;
  @ApiProperty() @IsString() @MinLength(1) purpose: string;

  @ApiProperty({ required: false, description: 'Surveys only - free-text appointment preference.' })
  @IsOptional() @IsString() accessPreferences?: string;

  @ApiProperty({ required: false, description: 'Required when the Specialist survey item is selected.' })
  @IsOptional() @IsString() specialIssueDescription?: string;

  @ApiProperty() @IsString() @MinLength(1) contactName: string;
  @ApiProperty() @IsEmail() contactEmail: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() contactPhone?: string;

  @ApiProperty({ description: 'Must be true - "share these details with the selected service provider".' })
  @IsBoolean() consent: boolean;
}
