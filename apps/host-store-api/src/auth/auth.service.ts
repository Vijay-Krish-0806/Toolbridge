/**
 * Staff login: checks the password and signs a JWT (HS256 via @nestjs/jwt) carrying id, email and
 * role. The token is STATELESS: the guard trusts its signature and expiry, with no database read.
 */
import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { MODEL } from '../domain/models.js';
import type { User } from '../domain/user.schema.js';
import type { AuthUser, JwtPayload } from './auth.decorators.js';
import type { StaffDto, TokenDto } from './auth.dto.js';
import { DUMMY_PASSWORD_HASH, verifyPassword } from './password.js';

/** Access tokens live one hour; then the client logs in again. */
export const TOKEN_TTL_SECONDS = 3600;

/** Login and profile lookups for staff. */
@Injectable()
export class AuthService {
  constructor(
    @InjectModel(MODEL.User.name) private readonly users: Model<User>,
    private readonly jwt: JwtService,
  ) {}

  /** Checks email and password; returns a signed access token, or 401 with one message for both failures. */
  async login(email: string, password: string): Promise<TokenDto> {
    const user = await this.users.findOne({ email: email.toLowerCase() }).lean().exec();
    // Same message AND the same work for "no such user" and "wrong password", so neither the text
    // nor the response time tells a caller which emails exist: scrypt always runs once.
    const passwordOk = verifyPassword(password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
    if (!user || !passwordOk) {
      throw new UnauthorizedException('Invalid email or password.');
    }
    const payload: JwtPayload = { sub: user._id.toHexString(), email: user.email, role: user.role };
    return {
      accessToken: await this.jwt.signAsync(payload),
      tokenType: 'Bearer',
      expiresIn: TOKEN_TTL_SECONDS,
      role: user.role,
    };
  }

  /** The current staff member's profile, read fresh from the database. */
  async me(authUser: AuthUser): Promise<StaffDto> {
    const user = await this.users.findById(authUser.id, { passwordHash: 0 }).lean().exec();
    if (!user) throw new NotFoundException('This staff account no longer exists.');
    return { _id: user._id.toHexString(), name: user.name, email: user.email, role: user.role };
  }
}
