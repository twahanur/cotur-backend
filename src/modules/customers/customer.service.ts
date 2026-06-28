import { OtpType, Prisma, Role, VerificationStatus } from "@prisma/client";
import { prisma } from "../../config/prisma";
import ApiError from "../../utils/ApiError";
import { generateOTP } from "../../utils/generateOTP";
import { SmsService } from "../../services/sms.service";
import {
  calculatePagination,
  IPaginationOptions,
} from "../../utils/pagination";
import { ICustomerFilters } from "./customer.interface";

export class CustomerService {
  /**
   * Initiates the OTP SMS request for customer verification.
   */
  public static async sendOtp(phoneNumber: string): Promise<void> {
    // Check resend cooldown
    const existingOtp = await prisma.otp.findFirst({
      where: { target: phoneNumber, type: OtpType.CUSTOMER_VERIFICATION },
      orderBy: { createdAt: "desc" },
    });

    if (
      existingOtp &&
      existingOtp.cooldownUntil &&
      new Date() < existingOtp.cooldownUntil
    ) {
      const remainingSeconds = Math.ceil(
        (existingOtp.cooldownUntil.getTime() - Date.now()) / 1000,
      );
      throw new ApiError(
        429,
        `Please wait ${remainingSeconds} seconds before requesting another OTP`,
      );
    }

    const otpCode = generateOTP();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 mins validity
    const cooldownUntil = new Date(Date.now() + 60 * 1000); // 1 min cooldown

    await prisma.otp.create({
      data: {
        type: OtpType.CUSTOMER_VERIFICATION,
        target: phoneNumber,
        code: otpCode,
        expiresAt,
        cooldownUntil,
      },
    });

    const messageBody = `Your customer verification OTP is ${otpCode}. Valid for 5 minutes.`;
    const smsSent = await SmsService.sendSms(phoneNumber, messageBody);
    if (!smsSent) {
      throw new ApiError(500, `Failed to send verification OTP via SMS`);
    }
  }

  /**
   * Verifies the OTP and creates the Customer record under the collecting agent.
   */
  public static async verifyAndCreateCustomer(
    agentId: string,
    customerData: {
      name: string;
      phoneNumber: string;
      location: string;
      interestedProduct: string;
    },
    code: string,
  ) {
    const { name, phoneNumber, location, interestedProduct } = customerData;

    const otpRecord = await prisma.otp.findFirst({
      where: { target: phoneNumber, type: OtpType.CUSTOMER_VERIFICATION },
      orderBy: { createdAt: "desc" },
    });

    if (!otpRecord) {
      throw new ApiError(
        400,
        "No OTP verification request found for this phone number",
      );
    }

    if (new Date() > otpRecord.expiresAt) {
      throw new ApiError(400, "OTP has expired. Please request a new one.");
    }

    if (otpRecord.attempts >= 3) {
      throw new ApiError(
        400,
        "Maximum validation attempts exceeded. Please request a new OTP.",
      );
    }

    // Match code
    if (otpRecord.code !== code) {
      await prisma.otp.update({
        where: { id: otpRecord.id },
        data: { attempts: { increment: 1 } },
      });
      throw new ApiError(400, "Invalid OTP code");
    }

    // Create the customer with status VERIFIED
    const customer = await prisma.$transaction(async (tx) => {
      const c = await tx.customer.create({
        data: {
          name,
          phoneNumber,
          location,
          interestedProduct,
          verificationStatus: VerificationStatus.VERIFIED,
          collectedById: agentId,
        },
      });

      // Clear the OTP record
      await tx.otp.delete({
        where: { id: otpRecord.id },
      });

      return c;
    });

    return customer;
  }

  /**
   * Retrieves a paginated list of customers, enforcing visibility restrictions:
   * Agents can only see their own collections. Admins can see all.
   */
  public static async getCustomers(
    user: { userId: string; role: Role },
    filters: ICustomerFilters,
    options: IPaginationOptions,
  ) {
    const { page, limit, skip, sortBy, sortOrder } =
      calculatePagination(options);
    const {
      name,
      phoneNumber,
      interestedProduct,
      collectedById,
      location,
      verificationStatus,
      startDate,
      endDate,
      searchTerm,
    } = filters;

    const andConditions: Prisma.CustomerWhereInput[] = [{ isDeleted: false }];

    // Role-based visibility enforcement
    if (user.role === Role.AGENT) {
      andConditions.push({ collectedById: user.userId });
    } else if (collectedById) {
      // Admins/Super Admins can filter by agent
      andConditions.push({ collectedById });
    }

    // Direct filters
    if (name) {
      andConditions.push({ name: { contains: name, mode: "insensitive" } });
    }
    if (phoneNumber) {
      andConditions.push({
        phoneNumber: { contains: phoneNumber, mode: "insensitive" },
      });
    }
    if (location) {
      andConditions.push({
        location: { contains: location, mode: "insensitive" },
      });
    }
    if (interestedProduct) {
      andConditions.push({
        interestedProduct: { contains: interestedProduct, mode: "insensitive" },
      });
    }
    if (verificationStatus) {
      andConditions.push({ verificationStatus });
    }

    // Date range filter
    if (startDate || endDate) {
      const dateFilter: Prisma.DateTimeFilter = {};
      if (startDate) {
        dateFilter.gte = new Date(startDate);
      }
      if (endDate) {
        dateFilter.lte = new Date(endDate);
      }
      andConditions.push({ collectionDate: dateFilter });
    }

    // General search term query (across name, phone, location, product)
    if (searchTerm) {
      andConditions.push({
        OR: [
          { name: { contains: searchTerm, mode: "insensitive" } },
          { phoneNumber: { contains: searchTerm, mode: "insensitive" } },
          { location: { contains: searchTerm, mode: "insensitive" } },
          { interestedProduct: { contains: searchTerm, mode: "insensitive" } },
        ],
      });
    }

    const whereConditions: Prisma.CustomerWhereInput = { AND: andConditions };

    const customers = await prisma.customer.findMany({
      where: whereConditions,
      skip,
      take: limit,
      orderBy: { [sortBy]: sortOrder },
      include: {
        collectedBy: {
          select: {
            id: true,
            fullName: true,
            email: true,
            phoneNumber: true,
          },
        },
      },
    });

    const total = await prisma.customer.count({ where: whereConditions });
    const totalPages = Math.ceil(total / limit);

    return {
      meta: {
        page,
        limit,
        total,
        totalPages,
      },
      data: customers,
    };
  }

  /**
   * Retrieves a single customer record by ID, enforcing agent boundary constraints.
   */
  public static async getCustomerById(
    user: { userId: string; role: Role },
    customerId: string,
  ) {
    const customer = await prisma.customer.findUnique({
      where: { id: customerId },
      include: {
        collectedBy: {
          select: {
            id: true,
            fullName: true,
            email: true,
          },
        },
      },
    });

    if (!customer || customer.isDeleted) {
      throw new ApiError(404, "Customer not found");
    }

    // Enforce visibility limit
    if (user.role === Role.AGENT && customer.collectedById !== user.userId) {
      throw new ApiError(
        403,
        "Forbidden: You cannot access other agents' customer records",
      );
    }

    return customer;
  }

  /**
   * Updates a customer and logs change details in CustomerHistory.
   */
  public static async updateCustomer(
    updaterId: string,
    user: { userId: string; role: Role },
    customerId: string,
    payload: {
      name?: string;
      phoneNumber?: string;
      location?: string;
      interestedProduct?: string;
    },
  ) {
    const customer = await prisma.customer.findUnique({
      where: { id: customerId },
    });

    if (!customer || customer.isDeleted) {
      throw new ApiError(404, "Customer not found");
    }

    // Agent validation
    if (user.role === Role.AGENT && customer.collectedById !== user.userId) {
      throw new ApiError(
        403,
        "Forbidden: You cannot update other agents' customer records",
      );
    }

    // Construct history tracking details
    const oldValues: Record<string, any> = {};
    const newValues: Record<string, any> = {};

    Object.keys(payload).forEach((key) => {
      const k = key as keyof typeof payload;
      if (payload[k] !== undefined && payload[k] !== customer[k]) {
        oldValues[k] = customer[k];
        newValues[k] = payload[k];
      }
    });

    // If no changes, avoid database transaction
    if (Object.keys(newValues).length === 0) {
      return customer;
    }

    const updatedCustomer = await prisma.$transaction(async (tx) => {
      const c = await tx.customer.update({
        where: { id: customerId },
        data: payload,
      });

      // Write change audit log to CustomerHistory
      await tx.customerHistory.create({
        data: {
          customerId: customer.id,
          oldValues,
          newValues,
          updatedById: updaterId,
        },
      });

      return c;
    });

    return updatedCustomer;
  }

  /**
   * Soft deletes a customer record.
   */
  public static async deleteCustomer(
    user: { userId: string; role: Role },
    customerId: string,
  ) {
    const customer = await prisma.customer.findUnique({
      where: { id: customerId },
    });

    if (!customer || customer.isDeleted) {
      throw new ApiError(404, "Customer not found");
    }

    // Agent check
    if (user.role === Role.AGENT && customer.collectedById !== user.userId) {
      throw new ApiError(
        403,
        "Forbidden: You cannot delete other agents' customer records",
      );
    }

    const deletedCustomer = await prisma.customer.update({
      where: { id: customerId },
      data: {
        isDeleted: true,
        deletedAt: new Date(),
      },
    });

    return deletedCustomer;
  }
}
