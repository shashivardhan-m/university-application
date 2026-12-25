import {describe,it,expect} from 'vitest';
import {authError,callbackError} from './auth';
describe('auth recovery',()=>{
 it('provides guidance for unconfirmed email',()=>expect(authError({code:'email_not_confirmed'})).toContain('resend'));
 it('handles failed email delivery',()=>expect(authError({code:'email_address_not_authorized'})).toContain('site owner'));
 it('provides network and rate limit guidance',()=>{expect(authError(new Error('Failed to fetch'))).toContain('connection');expect(authError({code:'over_email_send_rate_limit'})).toContain('Wait')});
 it('handles expired confirmation callbacks without reflecting raw message',()=>expect(callbackError('https://example.com/#error=access_denied&error_code=otp_expired&error_description=SECRET')).not.toContain('SECRET'));
 it('leaves valid callbacks alone',()=>expect(callbackError('https://example.com/#access_token=example')).toBe(''));
});
