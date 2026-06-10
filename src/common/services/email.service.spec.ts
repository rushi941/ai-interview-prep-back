import { Test, TestingModule } from '@nestjs/testing';
import { EmailService } from './email.service';

describe('EmailService', () => {
  let service: EmailService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [EmailService],
    }).compile();

    service = module.get<EmailService>(EmailService);
  });

  it('should run sendEmail successfully without errors', async () => {
    const consoleSpy = jest.spyOn(console, 'log').mockImplementation();
    await expect(service.sendEmail('test@example.com', 'Subject', 'Body')).resolves.not.toThrow();
    expect(consoleSpy).toHaveBeenCalledWith(`To: test@example.com`);
    consoleSpy.mockRestore();
  });
});
