import { 
  campaigns,
  projects,
  assessments,
  blocks,
  assessmentSubmissions,
  blockResponses,
  apiKeys,
  webhookEvents,
  clients,
  users,
  platformSettings,
  platformSettingsGlobal,
  clientUsers,
  userAccessPermissions,
  userInvites,
  subscriptionPlans,
  subscriptions,
  clientCredits,
  creditTransactions,
  blockCreditCosts,
  proctoringCreditCosts,
  type Campaign,
  type InsertCampaign,
  type Project,
  type InsertProject,
  type Assessment,
  type InsertAssessment,
  type Block,
  type InsertBlock,
  type AssessmentSubmission,
  type InsertAssessmentSubmission,
  type BlockResponse,
  type InsertBlockResponse,
  type ApiKey,
  type InsertApiKey,
  type WebhookEvent,
  type InsertWebhookEvent,
  type Client,
  type InsertClient,
  type PlatformSettingsGlobal,
  type InsertPlatformSettingsGlobal,
  type PlatformSettings,
  type InsertPlatformSettings,
  type User,
  type InsertUser,
  type ClientUser,
  type InsertClientUser,
  type UserAccessPermission,
  type InsertUserAccessPermission,
  type UserInvite,
  type InsertUserInvite,
  type LivenessCheck,
  type InsertLivenessCheck,
  type SubscriptionPlan,
  type InsertSubscriptionPlan,
  type Subscription,
  type InsertSubscription,
  type ClientCredits,
  type InsertClientCredits,
  type CreditTransaction,
  type InsertCreditTransaction,
  type BlockCreditCost,
  type InsertBlockCreditCost,
  type ProctoringCreditCost,
  type InsertProctoringCreditCost,
  livenessChecks,
} from "../shared/schema";
import { db } from "./db";
import { eq, and, desc, asc, count, or, lt, inArray } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { randomUUID, createHash } from "crypto";
import { withProvidersEnabledFromKeys, llmConfigNeedsEnabledSync } from "./utils/llmConfigHelpers";

export class Storage {
  // Utility method to clear all assessment data (for development)
  async clearAllAssessmentData(): Promise<void> {
    // Delete in order respecting foreign key constraints
    // Note: We DON'T delete clients table - that's needed for the dev client
    await db.execute(sql`TRUNCATE TABLE block_responses CASCADE`);
    await db.execute(sql`TRUNCATE TABLE assessment_submissions CASCADE`);
    await db.execute(sql`TRUNCATE TABLE blocks CASCADE`);
    await db.execute(sql`TRUNCATE TABLE assessments CASCADE`);
    await db.execute(sql`TRUNCATE TABLE projects CASCADE`);
    await db.execute(sql`TRUNCATE TABLE campaigns CASCADE`);
    // Clients table is NOT cleared - we need the dev client to remain
  }

  // Client methods
  async getClient(id: string): Promise<Client | undefined> {
    const [client] = await db
      .select()
      .from(clients)
      .where(eq(clients.id, id));
    return client || undefined;
  }

  async createClient(insertClient: InsertClient): Promise<Client> {
    try {
      const [client] = await db.insert(clients).values([insertClient]).returning();
      return client;
    } catch (error: any) {
      console.error("[Storage] Error creating client:", error);
      console.error("[Storage] Error details:", {
        message: error?.message,
        code: error?.code,
        detail: error?.detail,
        constraint: error?.constraint,
        name: error?.name,
      });
      throw error;
    }
  }

  async updateClient(id: string, updateClient: Partial<InsertClient>): Promise<Client> {
    const [updated] = await db
      .update(clients)
      .set({ ...updateClient, updatedAt: new Date() })
      .where(eq(clients.id, id))
      .returning();
    return updated;
  }

  async deleteClient(id: string): Promise<void> {
    // Delete client and all related data
    // Note: Due to CASCADE constraints, related data in client_users, subscriptions, 
    // and client_credits will be automatically deleted
    // However, we need to handle campaigns, projects, and assessments manually
    // as they may not have CASCADE constraints
    
    // First, get all campaigns for this client
    const clientCampaigns = await db
      .select()
      .from(campaigns)
      .where(eq(campaigns.clientId, id));
    
    // Delete all assessments, blocks, and submissions for each campaign's projects
    for (const campaign of clientCampaigns) {
      const campaignProjects = await db
        .select()
        .from(projects)
        .where(eq(projects.campaignId, campaign.id));
      
      for (const project of campaignProjects) {
        const projectAssessments = await db
          .select()
          .from(assessments)
          .where(eq(assessments.projectId, project.id));
        
        for (const assessment of projectAssessments) {
          // Get all submissions for this assessment to delete block responses
          const submissions = await db
            .select()
            .from(assessmentSubmissions)
            .where(eq(assessmentSubmissions.assessmentId, assessment.id));
          
          // Delete block responses for each submission
          for (const submission of submissions) {
            await db.delete(blockResponses).where(eq(blockResponses.submissionId, submission.id));
          }
          
          // Delete assessment submissions
          await db.delete(assessmentSubmissions).where(eq(assessmentSubmissions.assessmentId, assessment.id));
          // Delete blocks
          await db.delete(blocks).where(eq(blocks.assessmentId, assessment.id));
          // Delete assessment access permissions (using resourceType and resourceId)
          await db.delete(userAccessPermissions).where(
            and(
              eq(userAccessPermissions.resourceType, "assessment"),
              eq(userAccessPermissions.resourceId, assessment.id)
            )
          );
        }
        
        // Delete assessments
        await db.delete(assessments).where(eq(assessments.projectId, project.id));
        // Delete project access permissions (using resourceType and resourceId)
        await db.delete(userAccessPermissions).where(
          and(
            eq(userAccessPermissions.resourceType, "project"),
            eq(userAccessPermissions.resourceId, project.id)
          )
        );
      }
      
      // Delete projects
      await db.delete(projects).where(eq(projects.campaignId, campaign.id));
      // Delete campaign access permissions (using resourceType and resourceId)
      await db.delete(userAccessPermissions).where(
        and(
          eq(userAccessPermissions.resourceType, "campaign"),
          eq(userAccessPermissions.resourceId, campaign.id)
        )
      );
    }
    
    // Delete campaigns
    await db.delete(campaigns).where(eq(campaigns.clientId, id));
    
    // Delete client-level access permissions
    await db.delete(userAccessPermissions).where(
      eq(userAccessPermissions.clientId, id)
    );
    
    // Delete credit transactions for this client
    await db.delete(creditTransactions).where(
      eq(creditTransactions.clientId, id)
    );
    
    // Finally, delete the client itself
    // This will cascade delete: client_users, subscriptions, client_credits
    await db.delete(clients).where(eq(clients.id, id));
  }

  async getClientUsers(clientId: string): Promise<(ClientUser & { user: User })[]> {
    const clientUsersList = await db
      .select()
      .from(clientUsers)
      .where(eq(clientUsers.clientId, clientId));

    // Fetch user details for each client user
    const usersWithDetails = await Promise.all(
      clientUsersList.map(async (cu) => {
        const user = await this.getUser(cu.userId);
        return {
          ...cu,
          user: user!,
        };
      })
    );

    return usersWithDetails.filter((item) => item.user !== undefined);
  }

  // Campaign methods
  async getCampaigns(clientId: string): Promise<Campaign[]> {
    return await db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.clientId, clientId), eq(campaigns.archived, false)))
      .orderBy(desc(campaigns.updatedAt));
  }

  async getCampaign(id: string, clientId: string): Promise<Campaign | undefined> {
    const [campaign] = await db
      .select()
      .from(campaigns)
      .where(and(eq(campaigns.id, id), eq(campaigns.clientId, clientId)));
    return campaign || undefined;
  }

  async createCampaign(insertCampaign: InsertCampaign): Promise<Campaign> {
    const campaignData = {
      ...insertCampaign,
      tags: Array.isArray(insertCampaign.tags) ? insertCampaign.tags : []
    } as InsertCampaign;
    
    try {
      const [campaign] = await db.insert(campaigns).values([campaignData]).returning();
      return campaign;
    } catch (error: any) {
      console.error("[Storage] Error creating campaign:", error);
      console.error("[Storage] Campaign data:", JSON.stringify(campaignData, null, 2));
      console.error("[Storage] Error details:", {
        message: error?.message,
        code: error?.code,
        detail: error?.detail,
        constraint: error?.constraint,
        name: error?.name,
      });
      throw error;
    }
  }

  async updateCampaign(id: string, clientId: string, updateCampaign: Partial<InsertCampaign>): Promise<Campaign> {
    const campaignData = {
      ...updateCampaign,
      tags: updateCampaign.tags ? (Array.isArray(updateCampaign.tags) ? updateCampaign.tags : []) : undefined,
      updatedAt: new Date()
    } as Partial<InsertCampaign>;
    const [campaign] = await db
      .update(campaigns)
      .set(campaignData)
      .where(and(eq(campaigns.id, id), eq(campaigns.clientId, clientId)))
      .returning();
    return campaign;
  }

  async deleteCampaign(id: string, clientId: string): Promise<void> {
    await db.delete(campaigns).where(and(eq(campaigns.id, id), eq(campaigns.clientId, clientId)));
  }

  // Project methods
  async getProjects(campaignId: string, clientId: string): Promise<Project[]> {
    return await db
      .select()
      .from(projects)
      .where(and(eq(projects.campaignId, campaignId), eq(projects.clientId, clientId), eq(projects.archived, false)))
      .orderBy(desc(projects.updatedAt));
  }

  async getProject(id: string, clientId: string): Promise<Project | undefined> {
    const [project] = await db
      .select()
      .from(projects)
      .where(and(eq(projects.id, id), eq(projects.clientId, clientId)));
    return project || undefined;
  }

  async createProject(insertProject: InsertProject): Promise<Project> {
    const projectData = {
      ...insertProject,
      tags: Array.isArray(insertProject.tags) ? insertProject.tags : []
    } as InsertProject;
    const [project] = await db.insert(projects).values([projectData]).returning();
    return project;
  }

  async updateProject(id: string, clientId: string, updateProject: Partial<InsertProject>): Promise<Project> {
    const projectData = {
      ...updateProject,
      tags: updateProject.tags ? (Array.isArray(updateProject.tags) ? updateProject.tags : []) : undefined,
      updatedAt: new Date()
    } as Partial<InsertProject>;
    const [project] = await db
      .update(projects)
      .set(projectData)
      .where(and(eq(projects.id, id), eq(projects.clientId, clientId)))
      .returning();
    return project;
  }

  async deleteProject(id: string, clientId: string): Promise<void> {
    await db.delete(projects).where(and(eq(projects.id, id), eq(projects.clientId, clientId)));
  }

  // Assessment methods
  async getAssessments(projectId: string, clientId: string): Promise<Assessment[]> {
    return await db
      .select()
      .from(assessments)
      .where(and(eq(assessments.projectId, projectId), eq(assessments.clientId, clientId), eq(assessments.archived, false)))
      .orderBy(desc(assessments.updatedAt));
  }

  async getAllAssessments(clientId: string): Promise<Assessment[]> {
    return await db
      .select()
      .from(assessments)
      .where(and(eq(assessments.clientId, clientId), eq(assessments.archived, false)))
      .orderBy(desc(assessments.updatedAt));
  }

  async getAssessmentsWithMetadata(clientId: string): Promise<Array<Assessment & {
    submissionCount: number;
    lastActivity: Date | null;
  }>> {
    try {
      // Get all assessments
      const allAssessments = await this.getAllAssessments(clientId);
      
      if (allAssessments.length === 0) {
        return [];
      }

      // Get all submission metadata in one query
      const assessmentIds = allAssessments.map(a => a.id);
      const submissionMetadata = await db
        .select({
          assessmentId: assessmentSubmissions.assessmentId,
          createdAt: assessmentSubmissions.createdAt,
        })
        .from(assessmentSubmissions)
        .where(inArray(assessmentSubmissions.assessmentId, assessmentIds));

      // Group by assessment ID
      const metadataMap = new Map<string, { count: number; lastActivity: Date | null }>();
      for (const sub of submissionMetadata) {
        if (!sub.assessmentId) continue;
        const existing = metadataMap.get(sub.assessmentId) || { count: 0, lastActivity: null };
        existing.count++;
        const subDate = sub.createdAt ? new Date(sub.createdAt) : null;
        if (subDate && (!existing.lastActivity || subDate > existing.lastActivity)) {
          existing.lastActivity = subDate;
        }
        metadataMap.set(sub.assessmentId, existing);
      }

      // Combine assessments with metadata
      const assessmentsWithMetadata = allAssessments.map((assessment) => {
        const metadata = metadataMap.get(assessment.id) || { count: 0, lastActivity: null };
        return {
          ...assessment,
          submissionCount: metadata.count,
          lastActivity: metadata.lastActivity,
        };
      });

      // Sort by last activity (most recent first), then by updatedAt
      return assessmentsWithMetadata.sort((a, b) => {
        const aDate = a.lastActivity || a.updatedAt;
        const bDate = b.lastActivity || b.updatedAt;
        if (!aDate && !bDate) return 0;
        if (!aDate) return 1;
        if (!bDate) return -1;
        return new Date(bDate).getTime() - new Date(aDate).getTime();
      });
    } catch (error: any) {
      console.error("[Storage] Error in getAssessmentsWithMetadata:", error);
      console.error("[Storage] Error stack:", error?.stack);
      throw error;
    }
  }

  async getAssessment(id: string, clientId: string): Promise<Assessment | undefined> {
    const [assessment] = await db
      .select()
      .from(assessments)
      .where(and(eq(assessments.id, id), eq(assessments.clientId, clientId)));
    return assessment || undefined;
  }

  async getAssessmentByPublicUrl(publicUrl: string): Promise<Assessment | undefined> {
    const [assessment] = await db
      .select()
      .from(assessments)
      .where(and(eq(assessments.publicUrl, publicUrl), eq(assessments.status, "published")));
    return assessment || undefined;
  }

  async createAssessment(insertAssessment: InsertAssessment): Promise<Assessment> {
    const assessmentData = {
      ...insertAssessment,
      tags: Array.isArray(insertAssessment.tags) ? insertAssessment.tags : [],
      settings: insertAssessment.settings || {}
    } as InsertAssessment;
    const [assessment] = await db.insert(assessments).values([assessmentData]).returning();
    return assessment;
  }

  async updateAssessment(id: string, clientId: string, updateAssessment: Partial<InsertAssessment>): Promise<Assessment> {
    const assessmentData = {
      ...updateAssessment,
      tags: updateAssessment.tags ? (Array.isArray(updateAssessment.tags) ? updateAssessment.tags : []) : undefined,
      updatedAt: new Date()
    } as Partial<InsertAssessment>;
    const [assessment] = await db
      .update(assessments)
      .set(assessmentData)
      .where(and(eq(assessments.id, id), eq(assessments.clientId, clientId)))
      .returning();
    return assessment;
  }

  async deleteAssessment(id: string, clientId: string): Promise<void> {
    await db.delete(assessments).where(and(eq(assessments.id, id), eq(assessments.clientId, clientId)));
  }

  async cloneAssessment(assessmentId: string, clientId: string, targetProjectId: string, newName?: string): Promise<Assessment> {
    // Get the original assessment
    const originalAssessment = await this.getAssessment(assessmentId, clientId);
    if (!originalAssessment) {
      throw new Error("Assessment not found");
    }

    // Get all blocks for the original assessment
    const originalBlocks = await this.getBlocks(assessmentId);

    // Create new assessment with copied data
    const clonedAssessment = await this.createAssessment({
      name: newName || `${originalAssessment.name} (Copy)`,
      description: originalAssessment.description,
      projectId: targetProjectId,
      clientId: clientId,
      status: "draft", // Always clone as draft
      archived: false,
      tags: originalAssessment.tags ? [...originalAssessment.tags] : [],
      settings: originalAssessment.settings ? JSON.parse(JSON.stringify(originalAssessment.settings)) : {},
      // Don't copy publicUrl, publishedAt, version - these are unique to the original
      publicUrl: null,
      version: 1,
    });

    // Clone all blocks
    for (const originalBlock of originalBlocks) {
      await this.createBlock({
        assessmentId: clonedAssessment.id,
        type: originalBlock.type,
        title: originalBlock.title,
        instructions: originalBlock.instructions,
        required: originalBlock.required,
        timeLimitSeconds: originalBlock.timeLimitSeconds,
        order: originalBlock.order,
        groupId: originalBlock.groupId,
        config: originalBlock.config ? JSON.parse(JSON.stringify(originalBlock.config)) : {},
      });
    }

    return clonedAssessment;
  }

  async moveAssessment(assessmentId: string, clientId: string, targetProjectId: string): Promise<Assessment> {
    const assessment = await this.getAssessment(assessmentId, clientId);
    if (!assessment) {
      throw new Error("Assessment not found");
    }

    // Update the projectId
    const [updated] = await db
      .update(assessments)
      .set({
        projectId: targetProjectId,
        updatedAt: new Date(),
      })
      .where(and(eq(assessments.id, assessmentId), eq(assessments.clientId, clientId)))
      .returning();
    
    return updated;
  }

  async publishAssessment(id: string, clientId: string): Promise<Assessment> {
    const assessment = await this.getAssessment(id, clientId);
    if (!assessment) throw new Error("Assessment not found");
    
    // Generate unique public URL if not already published
    const publicUrl = assessment.publicUrl || `assessment-${randomUUID().substring(0, 8)}`;
    
    const [published] = await db
      .update(assessments)
      .set({
        status: "published",
        publicUrl,
        publishedAt: assessment.publishedAt || new Date(),
        version: assessment.version + 1,
        updatedAt: new Date()
      })
      .where(and(eq(assessments.id, id), eq(assessments.clientId, clientId)))
      .returning();
    return published;
  }

  async unpublishAssessment(id: string, clientId: string): Promise<Assessment> {
    const assessment = await this.getAssessment(id, clientId);
    if (!assessment) throw new Error("Assessment not found");
    
    const [unpublished] = await db
      .update(assessments)
      .set({
        status: "draft",
        publicUrl: null, // Clear public URL to make it unavailable
        updatedAt: new Date()
      })
      .where(and(eq(assessments.id, id), eq(assessments.clientId, clientId)))
      .returning();
    return unpublished;
  }

  // Block methods
  async getBlocks(assessmentId: string): Promise<Block[]> {
    return await db
      .select()
      .from(blocks)
      .where(eq(blocks.assessmentId, assessmentId))
      .orderBy(asc(blocks.order));
  }

  async getBlock(id: string): Promise<Block | undefined> {
    const [block] = await db.select().from(blocks).where(eq(blocks.id, id));
    return block || undefined;
  }

  async createBlock(insertBlock: InsertBlock): Promise<Block> {
    // Get max order for this assessment
    const existingBlocks = await this.getBlocks(insertBlock.assessmentId);
    const maxOrder = existingBlocks.length > 0 ? Math.max(...existingBlocks.map(b => b.order)) : -1;
    
    const blockData = {
      ...insertBlock,
      order: insertBlock.order ?? maxOrder + 1,
      config: insertBlock.config || {}
    } as InsertBlock;
    const [block] = await db.insert(blocks).values([blockData]).returning();
    return block;
  }

  async updateBlock(id: string, updateBlock: Partial<InsertBlock>): Promise<Block> {
    const blockData = {
      ...updateBlock,
      updatedAt: new Date()
    } as Partial<InsertBlock>;
    const [block] = await db.update(blocks).set(blockData).where(eq(blocks.id, id)).returning();
    return block;
  }

  async deleteBlock(id: string): Promise<void> {
    await db.delete(blocks).where(eq(blocks.id, id));
  }

  async updateBlockOrder(blockIds: string[]): Promise<void> {
    // Update order for multiple blocks
    for (let i = 0; i < blockIds.length; i++) {
      await db.update(blocks)
        .set({ order: i, updatedAt: new Date() })
        .where(eq(blocks.id, blockIds[i]));
    }
  }

  // Assessment submission methods
  async createAssessmentSubmission(insertSubmission: InsertAssessmentSubmission): Promise<AssessmentSubmission> {
    const [submission] = await db.insert(assessmentSubmissions).values([insertSubmission]).returning();
    return submission;
  }

  async updateAssessmentSubmission(id: string, updateSubmission: Partial<InsertAssessmentSubmission>): Promise<AssessmentSubmission> {
    // If totalScore or maxScore is being updated, calculate result based on passMark
    if (updateSubmission.totalScore !== undefined || updateSubmission.maxScore !== undefined) {
      // Get current submission to access assessmentId
      const currentSubmission = await db
        .select({ assessmentId: assessmentSubmissions.assessmentId })
        .from(assessmentSubmissions)
        .where(eq(assessmentSubmissions.id, id))
        .limit(1);
      
      if (currentSubmission.length > 0) {
        // Get assessment to access passMark setting
        const assessment = await db
          .select({ settings: assessments.settings })
          .from(assessments)
          .where(eq(assessments.id, currentSubmission[0].assessmentId))
          .limit(1);
        
        if (assessment.length > 0) {
          const passMark = (assessment[0].settings as any)?.passMark;
          
          // Get current scores (use updated values if provided, otherwise fetch from DB)
          let totalScore = updateSubmission.totalScore;
          let maxScore = updateSubmission.maxScore;
          
          if (totalScore === undefined || maxScore === undefined) {
            const current = await db
              .select({ 
                totalScore: assessmentSubmissions.totalScore,
                maxScore: assessmentSubmissions.maxScore 
              })
              .from(assessmentSubmissions)
              .where(eq(assessmentSubmissions.id, id))
              .limit(1);
            
            if (current.length > 0) {
              totalScore = totalScore ?? current[0].totalScore;
              maxScore = maxScore ?? current[0].maxScore;
            }
          }
          
          // Calculate result
          if (totalScore !== null && totalScore !== undefined && 
              maxScore !== null && maxScore !== undefined && 
              maxScore > 0 && 
              passMark !== undefined && passMark !== null) {
            const percentage = (totalScore / maxScore) * 100;
            updateSubmission.result = percentage >= passMark ? "PASS" : "FAIL";
          } else {
            updateSubmission.result = null;
          }
        }
      }
    }
    
    const submissionData = {
      ...updateSubmission,
      updatedAt: new Date()
    } as Partial<InsertAssessmentSubmission>;
    const [submission] = await db
      .update(assessmentSubmissions)
      .set(submissionData)
      .where(eq(assessmentSubmissions.id, id))
      .returning();
    return submission;
  }

  // Block response methods
  async createBlockResponse(insertResponse: InsertBlockResponse): Promise<BlockResponse> {
    const [response] = await db.insert(blockResponses).values([insertResponse]).returning();
    return response;
  }

  async updateBlockResponse(id: string, updateResponse: Partial<InsertBlockResponse>): Promise<BlockResponse> {
    const responseData = {
      ...updateResponse,
      updatedAt: new Date()
    } as Partial<InsertBlockResponse>;
    const [response] = await db
      .update(blockResponses)
      .set(responseData)
      .where(eq(blockResponses.id, id))
      .returning();
    return response;
  }

  async getSubmissions(assessmentId: string, clientId: string): Promise<Array<AssessmentSubmission & {
    assessment: Assessment & { project: Project & { campaign: Campaign } };
  }>> {
    console.log(`[Storage] Fetching submissions for assessmentId: ${assessmentId}, clientId: ${clientId}`);
    // Use SQL joins to fetch all data in one query (same structure as getAllSubmissions)
    const result = await db
      .select({
        // Submission fields
        submissionId: assessmentSubmissions.id,
        submissionAssessmentId: assessmentSubmissions.assessmentId,
        submissionClientId: assessmentSubmissions.clientId,
        submissionEmail: assessmentSubmissions.email,
        submissionFirstName: assessmentSubmissions.firstName,
        submissionLastName: assessmentSubmissions.lastName,
        submissionName: assessmentSubmissions.name,
        submissionStatus: assessmentSubmissions.status,
        submissionProgress: assessmentSubmissions.progress,
        submissionSubmittedAt: assessmentSubmissions.submittedAt,
        submissionReviewerNotes: assessmentSubmissions.reviewerNotes,
        submissionTotalScore: assessmentSubmissions.totalScore,
        submissionMaxScore: assessmentSubmissions.maxScore,
        submissionResult: assessmentSubmissions.result,
        submissionIntegrityViolations: assessmentSubmissions.integrityViolations,
        submissionSystemInfo: assessmentSubmissions.systemInfo,
        submissionFaceEmbedding: assessmentSubmissions.faceEmbedding,
        submissionCountdownScreenshot: assessmentSubmissions.countdownScreenshot,
        submissionOneMinuteScreenshot: assessmentSubmissions.oneMinuteScreenshot,
        submissionTwoMinuteScreenshot: assessmentSubmissions.twoMinuteScreenshot,
        submissionPhotoIdScreenshot: assessmentSubmissions.photoIdScreenshot,
        submissionIdentityVerification: assessmentSubmissions.identityVerification,
        submissionCreatedAt: assessmentSubmissions.createdAt,
        submissionUpdatedAt: assessmentSubmissions.updatedAt,
        // Assessment fields
        assessmentId: assessments.id,
        assessmentProjectId: assessments.projectId,
        assessmentName: assessments.name,
        assessmentDescription: assessments.description,
        assessmentStatus: assessments.status,
        assessmentPublicUrl: assessments.publicUrl,
        assessmentVersion: assessments.version,
        assessmentPublishedAt: assessments.publishedAt,
        assessmentArchived: assessments.archived,
        assessmentTags: assessments.tags,
        assessmentSettings: assessments.settings,
        assessmentCreatedAt: assessments.createdAt,
        assessmentUpdatedAt: assessments.updatedAt,
        // Project fields
        projectId: projects.id,
        projectCampaignId: projects.campaignId,
        projectName: projects.name,
        projectDescription: projects.description,
        projectArchived: projects.archived,
        projectTags: projects.tags,
        projectCreatedAt: projects.createdAt,
        projectUpdatedAt: projects.updatedAt,
        // Campaign fields
        campaignId: campaigns.id,
        campaignName: campaigns.name,
        campaignDescription: campaigns.description,
        campaignArchived: campaigns.archived,
        campaignTags: campaigns.tags,
        campaignCreatedAt: campaigns.createdAt,
        campaignUpdatedAt: campaigns.updatedAt,
      })
      .from(assessmentSubmissions)
      .innerJoin(assessments, eq(assessmentSubmissions.assessmentId, assessments.id))
      .innerJoin(projects, eq(assessments.projectId, projects.id))
      .innerJoin(campaigns, eq(projects.campaignId, campaigns.id))
      .where(
        and(
          eq(assessmentSubmissions.assessmentId, assessmentId),
          eq(assessmentSubmissions.clientId, clientId)
        )
      )
      .orderBy(desc(assessmentSubmissions.createdAt));

    console.log(`[Storage] Found ${result.length} submissions with joins for assessment ${assessmentId}`);

    // Transform the flat result into nested structure (same as getAllSubmissions)
    const transformed = result.map((row) => {
      // Calculate result based on passMark from assessment settings
      let calculatedResult: "PASS" | "FAIL" | null = null;
      if (row.submissionTotalScore !== null && row.submissionMaxScore !== null && row.submissionMaxScore > 0) {
        const passMark = (row.assessmentSettings as any)?.passMark;
        if (passMark !== undefined && passMark !== null) {
          const percentage = (row.submissionTotalScore / row.submissionMaxScore) * 100;
          calculatedResult = percentage >= passMark ? "PASS" : "FAIL";
        }
      }
      
      return {
        id: row.submissionId,
        assessmentId: row.submissionAssessmentId,
        clientId: row.submissionClientId,
        email: row.submissionEmail,
        firstName: row.submissionFirstName,
        lastName: row.submissionLastName,
        name: row.submissionName,
        status: row.submissionStatus,
        progress: row.submissionProgress,
        submittedAt: row.submissionSubmittedAt,
        reviewerNotes: row.submissionReviewerNotes,
        totalScore: row.submissionTotalScore,
        maxScore: row.submissionMaxScore,
        result: calculatedResult || row.submissionResult || null,
        integrityViolations: row.submissionIntegrityViolations,
        systemInfo: row.submissionSystemInfo,
        faceEmbedding: row.submissionFaceEmbedding,
        countdownScreenshot: row.submissionCountdownScreenshot,
        oneMinuteScreenshot: row.submissionOneMinuteScreenshot,
        twoMinuteScreenshot: row.submissionTwoMinuteScreenshot,
        photoIdScreenshot: row.submissionPhotoIdScreenshot,
        identityVerification: row.submissionIdentityVerification,
        createdAt: row.submissionCreatedAt,
        updatedAt: row.submissionUpdatedAt,
        assessment: {
          id: row.assessmentId,
          projectId: row.assessmentProjectId,
          name: row.assessmentName,
          description: row.assessmentDescription,
          clientId: row.submissionClientId,
          status: row.assessmentStatus,
          publicUrl: row.assessmentPublicUrl,
          version: row.assessmentVersion,
          publishedAt: row.assessmentPublishedAt,
          archived: row.assessmentArchived,
          tags: row.assessmentTags,
          settings: row.assessmentSettings,
          createdAt: row.assessmentCreatedAt,
          updatedAt: row.assessmentUpdatedAt,
          project: {
          id: row.projectId,
          campaignId: row.projectCampaignId,
          name: row.projectName,
          description: row.projectDescription,
          clientId: row.submissionClientId,
          archived: row.projectArchived,
          tags: row.projectTags,
          createdAt: row.projectCreatedAt,
          updatedAt: row.projectUpdatedAt,
          campaign: {
            id: row.campaignId,
            name: row.campaignName,
            description: row.campaignDescription,
            clientId: row.submissionClientId,
            archived: row.campaignArchived,
            tags: row.campaignTags,
            createdAt: row.campaignCreatedAt,
            updatedAt: row.campaignUpdatedAt,
          },
        },
      },
      };
    }) as Array<AssessmentSubmission & {
      assessment: Assessment & { project: Project & { campaign: Campaign } };
    }>;

    console.log(`[Storage] Transformed ${transformed.length} submissions for assessment ${assessmentId}`);
    if (transformed.length > 0) {
      console.log(`[Storage] Sample submission:`, {
        id: transformed[0].id,
        assessmentName: transformed[0].assessment?.name,
        projectName: transformed[0].assessment?.project?.name,
        campaignName: transformed[0].assessment?.project?.campaign?.name,
      });
    }

    return transformed;
  }

  async deleteAssessmentSubmission(id: string, clientId: string): Promise<void> {
    // First verify the submission belongs to the client
    const submission = await this.getSubmission(id, clientId);
    if (!submission) {
      throw new Error("Submission not found or access denied");
    }
    // Delete will cascade to block_responses due to foreign key constraint
    await db.delete(assessmentSubmissions).where(eq(assessmentSubmissions.id, id));
  }

  async getAllSubmissions(clientId: string): Promise<Array<AssessmentSubmission & {
    assessment: Assessment & { project: Project & { campaign: Campaign } };
  }>> {
    console.log(`[Storage] Fetching all submissions for clientId: ${clientId}`);
    // Use SQL joins to fetch all data in one query
    const result = await db
      .select({
        // Submission fields
        submissionId: assessmentSubmissions.id,
        submissionAssessmentId: assessmentSubmissions.assessmentId,
        submissionClientId: assessmentSubmissions.clientId,
        submissionEmail: assessmentSubmissions.email,
        submissionFirstName: assessmentSubmissions.firstName,
        submissionLastName: assessmentSubmissions.lastName,
        submissionName: assessmentSubmissions.name,
        submissionStatus: assessmentSubmissions.status,
        submissionProgress: assessmentSubmissions.progress,
        submissionSubmittedAt: assessmentSubmissions.submittedAt,
        submissionReviewerNotes: assessmentSubmissions.reviewerNotes,
        submissionTotalScore: assessmentSubmissions.totalScore,
        submissionMaxScore: assessmentSubmissions.maxScore,
        submissionResult: assessmentSubmissions.result,
        submissionIntegrityViolations: assessmentSubmissions.integrityViolations,
        submissionSystemInfo: assessmentSubmissions.systemInfo,
        submissionFaceEmbedding: assessmentSubmissions.faceEmbedding,
        submissionCountdownScreenshot: assessmentSubmissions.countdownScreenshot,
        submissionOneMinuteScreenshot: assessmentSubmissions.oneMinuteScreenshot,
        submissionTwoMinuteScreenshot: assessmentSubmissions.twoMinuteScreenshot,
        submissionPhotoIdScreenshot: assessmentSubmissions.photoIdScreenshot,
        submissionIdentityVerification: assessmentSubmissions.identityVerification,
        submissionCreatedAt: assessmentSubmissions.createdAt,
        submissionUpdatedAt: assessmentSubmissions.updatedAt,
        // Assessment fields
        assessmentId: assessments.id,
        assessmentProjectId: assessments.projectId,
        assessmentName: assessments.name,
        assessmentDescription: assessments.description,
        assessmentStatus: assessments.status,
        assessmentPublicUrl: assessments.publicUrl,
        assessmentVersion: assessments.version,
        assessmentPublishedAt: assessments.publishedAt,
        assessmentArchived: assessments.archived,
        assessmentTags: assessments.tags,
        assessmentSettings: assessments.settings,
        assessmentCreatedAt: assessments.createdAt,
        assessmentUpdatedAt: assessments.updatedAt,
        // Project fields
        projectId: projects.id,
        projectCampaignId: projects.campaignId,
        projectName: projects.name,
        projectDescription: projects.description,
        projectArchived: projects.archived,
        projectTags: projects.tags,
        projectCreatedAt: projects.createdAt,
        projectUpdatedAt: projects.updatedAt,
        // Campaign fields
        campaignId: campaigns.id,
        campaignName: campaigns.name,
        campaignDescription: campaigns.description,
        campaignArchived: campaigns.archived,
        campaignTags: campaigns.tags,
        campaignCreatedAt: campaigns.createdAt,
        campaignUpdatedAt: campaigns.updatedAt,
      })
      .from(assessmentSubmissions)
      .innerJoin(assessments, eq(assessmentSubmissions.assessmentId, assessments.id))
      .innerJoin(projects, eq(assessments.projectId, projects.id))
      .innerJoin(campaigns, eq(projects.campaignId, campaigns.id))
      .where(eq(assessmentSubmissions.clientId, clientId))
      .orderBy(desc(assessmentSubmissions.createdAt));

    console.log(`[Storage] Found ${result.length} submissions with joins`);

    // Transform the flat result into nested structure
    const transformed = result.map((row) => {
      // Calculate result based on passMark from assessment settings
      let calculatedResult: "PASS" | "FAIL" | null = null;
      if (row.submissionTotalScore !== null && row.submissionMaxScore !== null && row.submissionMaxScore > 0) {
        const passMark = (row.assessmentSettings as any)?.passMark;
        if (passMark !== undefined && passMark !== null) {
          const percentage = (row.submissionTotalScore / row.submissionMaxScore) * 100;
          calculatedResult = percentage >= passMark ? "PASS" : "FAIL";
        }
      }
      
      return {
        id: row.submissionId,
        assessmentId: row.submissionAssessmentId,
        clientId: row.submissionClientId,
        email: row.submissionEmail,
        firstName: row.submissionFirstName,
        lastName: row.submissionLastName,
        name: row.submissionName,
        status: row.submissionStatus,
        progress: row.submissionProgress,
        submittedAt: row.submissionSubmittedAt,
        reviewerNotes: row.submissionReviewerNotes,
        totalScore: row.submissionTotalScore,
        maxScore: row.submissionMaxScore,
        result: calculatedResult || row.submissionResult || null,
        integrityViolations: row.submissionIntegrityViolations,
        systemInfo: row.submissionSystemInfo,
        faceEmbedding: row.submissionFaceEmbedding,
        countdownScreenshot: row.submissionCountdownScreenshot,
        oneMinuteScreenshot: row.submissionOneMinuteScreenshot,
        twoMinuteScreenshot: row.submissionTwoMinuteScreenshot,
        photoIdScreenshot: row.submissionPhotoIdScreenshot,
        identityVerification: row.submissionIdentityVerification,
        createdAt: row.submissionCreatedAt,
        updatedAt: row.submissionUpdatedAt,
      assessment: {
        id: row.assessmentId,
        projectId: row.assessmentProjectId,
        name: row.assessmentName,
        description: row.assessmentDescription,
        clientId: row.submissionClientId,
        status: row.assessmentStatus,
        publicUrl: row.assessmentPublicUrl,
        version: row.assessmentVersion,
        publishedAt: row.assessmentPublishedAt,
        archived: row.assessmentArchived,
        tags: row.assessmentTags,
        settings: row.assessmentSettings,
        createdAt: row.assessmentCreatedAt,
        updatedAt: row.assessmentUpdatedAt,
        project: {
          id: row.projectId,
          campaignId: row.projectCampaignId,
          name: row.projectName,
          description: row.projectDescription,
          clientId: row.submissionClientId,
          archived: row.projectArchived,
          tags: row.projectTags,
          createdAt: row.projectCreatedAt,
          updatedAt: row.projectUpdatedAt,
          campaign: {
            id: row.campaignId,
            name: row.campaignName,
            description: row.campaignDescription,
            clientId: row.submissionClientId,
            archived: row.campaignArchived,
            tags: row.campaignTags,
            createdAt: row.campaignCreatedAt,
            updatedAt: row.campaignUpdatedAt,
          },
        },
      },
      };
    }) as Array<AssessmentSubmission & {
      assessment: Assessment & { project: Project & { campaign: Campaign } };
    }>;

    console.log(`[Storage] Transformed ${transformed.length} submissions`);
    if (transformed.length > 0) {
      console.log(`[Storage] Sample submission:`, {
        id: transformed[0].id,
        assessmentName: transformed[0].assessment?.name,
        projectName: transformed[0].assessment?.project?.name,
        campaignName: transformed[0].assessment?.project?.campaign?.name,
      });
    }

    return transformed;
  }

  async getSubmission(id: string, clientId: string): Promise<AssessmentSubmission | undefined> {
    const [submission] = await db
      .select()
      .from(assessmentSubmissions)
      .where(
        and(
          eq(assessmentSubmissions.id, id),
          eq(assessmentSubmissions.clientId, clientId)
        )
      );
    return submission || undefined;
  }

  async getBlockResponses(submissionId: string): Promise<BlockResponse[]> {
    return await db
      .select()
      .from(blockResponses)
      .where(eq(blockResponses.submissionId, submissionId))
      .orderBy(asc(blockResponses.createdAt));
  }

  // =============================================================================
  // API KEY METHODS
  // =============================================================================

  /**
   * Hash an API key using SHA-256
   */
  private hashApiKey(key: string): string {
    return createHash("sha256").update(key).digest("hex");
  }

  /**
   * Generate a new API key
   */
  generateApiKey(): string {
    return `ak_${randomUUID().replace(/-/g, "")}${randomUUID().replace(/-/g, "").substring(0, 16)}`;
  }

  async createApiKey(insertApiKey: Omit<InsertApiKey, "keyHash"> & { plainKey?: string }): Promise<{ apiKey: ApiKey; plainKey: string }> {
    const plainKey = insertApiKey.plainKey || this.generateApiKey();
    const keyHash = this.hashApiKey(plainKey);
    
    const apiKeyData: InsertApiKey = {
      ...insertApiKey,
      keyHash,
    };

    const [apiKey] = await db.insert(apiKeys).values([apiKeyData]).returning();
    return { apiKey, plainKey };
  }

  async getApiKey(id: string, clientId: string): Promise<ApiKey | undefined> {
    const [apiKey] = await db
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.id, id), eq(apiKeys.clientId, clientId)));
    return apiKey || undefined;
  }

  async getApiKeyByHash(keyHash: string): Promise<ApiKey | undefined> {
    const [apiKey] = await db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.keyHash, keyHash));
    return apiKey || undefined;
  }

  async getApiKeyById(id: string): Promise<ApiKey | undefined> {
    const [apiKey] = await db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.id, id));
    return apiKey || undefined;
  }

  async validateApiKey(key: string): Promise<ApiKey | null> {
    const keyHash = this.hashApiKey(key);
    const apiKey = await this.getApiKeyByHash(keyHash);
    
    if (!apiKey) {
      return null;
    }

    // Check if key is active
    if (!apiKey.active) {
      return null;
    }

    // Check if key is expired
    if (apiKey.expiresAt && new Date(apiKey.expiresAt) < new Date()) {
      return null;
    }

    // Update last used timestamp
    await db
      .update(apiKeys)
      .set({ lastUsedAt: new Date(), updatedAt: new Date() })
      .where(eq(apiKeys.id, apiKey.id));

    return apiKey;
  }

  async getApiKeys(clientId: string): Promise<ApiKey[]> {
    return await db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.clientId, clientId))
      .orderBy(desc(apiKeys.createdAt));
  }

  async updateApiKey(id: string, clientId: string, updates: Partial<Pick<ApiKey, "name" | "permissions" | "webhookUrl" | "active" | "expiresAt">>): Promise<ApiKey> {
    const [apiKey] = await db
      .update(apiKeys)
      .set({ ...updates, updatedAt: new Date() })
      .where(and(eq(apiKeys.id, id), eq(apiKeys.clientId, clientId)))
      .returning();
    
    if (!apiKey) {
      throw new Error("API key not found");
    }
    
    return apiKey;
  }

  async deleteApiKey(id: string, clientId: string): Promise<void> {
    await db
      .delete(apiKeys)
      .where(and(eq(apiKeys.id, id), eq(apiKeys.clientId, clientId)));
  }

  // =============================================================================
  // WEBHOOK EVENT METHODS
  // =============================================================================

  async createWebhookEvent(insertWebhookEvent: Omit<InsertWebhookEvent, "id">): Promise<WebhookEvent> {
    const [event] = await db.insert(webhookEvents).values([insertWebhookEvent]).returning();
    return event;
  }

  async getWebhookEvent(id: string): Promise<WebhookEvent | undefined> {
    const [event] = await db
      .select()
      .from(webhookEvents)
      .where(eq(webhookEvents.id, id));
    return event || undefined;
  }

  async updateWebhookEvent(id: string, updates: Partial<Pick<WebhookEvent, "status" | "responseCode" | "responseBody" | "retryCount" | "sentAt">>): Promise<WebhookEvent> {
    const [event] = await db
      .update(webhookEvents)
      .set(updates)
      .where(eq(webhookEvents.id, id))
      .returning();
    
    if (!event) {
      throw new Error("Webhook event not found");
    }
    
    return event;
  }

  async getPendingWebhookEvents(limit: number = 100): Promise<WebhookEvent[]> {
    return await db
      .select()
      .from(webhookEvents)
      .where(
        and(
          eq(webhookEvents.status, "pending"),
          sql`${webhookEvents.retryCount} < 5` // Max 5 retries
        )
      )
      .orderBy(asc(webhookEvents.createdAt))
      .limit(limit);
  }

  async getWebhookEvents(apiKeyId?: string, limit: number = 100): Promise<WebhookEvent[]> {
    const conditions = apiKeyId 
      ? [eq(webhookEvents.apiKeyId, apiKeyId)]
      : [];
    
    return await db
      .select()
      .from(webhookEvents)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(webhookEvents.createdAt))
      .limit(limit);
  }

  // Platform Settings methods
  async getPlatformSettings(clientId: string): Promise<PlatformSettings | null> {
    try {
      const [settings] = await db
        .select()
        .from(platformSettings)
        .where(eq(platformSettings.clientId, clientId))
        .limit(1);
      return settings || null;
    } catch (error: any) {
      // Handle case where language column doesn't exist yet in production database
      // This can happen if the migration hasn't been run yet
      if (error?.message?.includes("column") && error?.message?.includes("language")) {
        console.warn("[Storage] Language column doesn't exist yet, fetching without it");
        // Try to select without language column by using raw SQL
        const result = await db.execute(sql`
          SELECT id, client_id, branding, domain, email_templates, storage_provider, 
                 storage_config, llm_config, domain_whitelist, video_recording_resolution, 
                 system_prompts, created_at, updated_at
          FROM platform_settings
          WHERE client_id = ${clientId}
          LIMIT 1
        `);
        if (result.rows && result.rows.length > 0) {
          const row = result.rows[0] as any;
          return {
            ...row,
            clientId: row.client_id,
            videoRecordingResolution: row.video_recording_resolution,
            systemPrompts: row.system_prompts,
            createdAt: row.created_at,
            updatedAt: row.updated_at,
            language: undefined, // Column doesn't exist yet
          } as PlatformSettings;
        }
        return null;
      }
      // Re-throw other errors
      throw error;
    }
  }

  // Global Platform Settings (singleton) methods
  private async getGlobalPlatformSettingsRow(): Promise<PlatformSettingsGlobal | null> {
    const [settings] = await db
      .select()
      .from(platformSettingsGlobal)
      .where(eq(platformSettingsGlobal.key, "global"))
      .limit(1);
    return settings || null;
  }

  private llmConfigHasApiKeys(llmConfig: PlatformSettings["llmConfig"] | null | undefined): boolean {
    if (!llmConfig) return false;
    return !!(
      (llmConfig.openai?.apiKey && llmConfig.openai.apiKey.length > 0) ||
      (llmConfig.googleGemini?.apiKey && llmConfig.googleGemini.apiKey.length > 0) ||
      (llmConfig.openRouter?.apiKey && llmConfig.openRouter.apiKey.length > 0)
    );
  }

  private async findLegacyClientLlmConfig(): Promise<PlatformSettings["llmConfig"] | null> {
    const allClients = await this.getAllClients();
    for (const client of allClients) {
      const clientSettings = await this.getPlatformSettings(client.id);
      const clientLlmConfig = clientSettings?.llmConfig;
      if (this.llmConfigHasApiKeys(clientLlmConfig)) {
        console.log(`[Storage] Found legacy LLM config on client ${client.id}, migrating to global settings`);
        return clientLlmConfig || null;
      }
    }
    return null;
  }

  async getGlobalPlatformSettings(): Promise<PlatformSettingsGlobal | null> {
    let settings = await this.getGlobalPlatformSettingsRow();

    if (!settings) {
      const legacyLlmConfig = await this.findLegacyClientLlmConfig();
      if (legacyLlmConfig) {
        return await this.upsertGlobalPlatformSettings({
          llmConfig: withProvidersEnabledFromKeys(legacyLlmConfig),
        });
      }
      return null;
    }

    if (!this.llmConfigHasApiKeys(settings.llmConfig)) {
      const legacyLlmConfig = await this.findLegacyClientLlmConfig();
      if (legacyLlmConfig) {
        return await this.upsertGlobalPlatformSettings({
          llmConfig: withProvidersEnabledFromKeys(legacyLlmConfig),
        });
      }
    }

    if (llmConfigNeedsEnabledSync(settings.llmConfig)) {
      return await this.upsertGlobalPlatformSettings({
        llmConfig: withProvidersEnabledFromKeys(settings.llmConfig),
      });
    }

    return settings;
  }

  async ensureGlobalPlatformSettings(): Promise<PlatformSettingsGlobal> {
    const existing = await this.getGlobalPlatformSettings();
    if (existing) {
      return existing;
    }
    return await this.upsertGlobalPlatformSettings({
      llmConfig: {
        openai: { enabled: false, model: "gpt-4" },
        googleGemini: { enabled: false, model: "gemini-pro" },
        openRouter: { enabled: false, defaultModel: "openai/gpt-4" },
        visionModel: "",
        aiBuilderModel: "",
      },
    });
  }

  async upsertGlobalPlatformSettings(
    settings: Partial<Omit<InsertPlatformSettingsGlobal, "key">>
  ): Promise<PlatformSettingsGlobal> {
    const existing = await this.getGlobalPlatformSettingsRow();

    const mergedLlmConfig =
      settings.llmConfig !== undefined
        ? this.mergeLlmConfig(existing?.llmConfig, settings.llmConfig)
        : existing?.llmConfig;

    const updateFields: any = {
      updatedAt: new Date(),
    };

    if (settings.llmConfig !== undefined) {
      updateFields.llmConfig = mergedLlmConfig;
    }

    const [result] = await db
      .insert(platformSettingsGlobal)
      .values({
        key: "global",
        llmConfig: mergedLlmConfig ?? {},
        updatedAt: new Date(),
      } as InsertPlatformSettingsGlobal)
      .onConflictDoUpdate({
        target: platformSettingsGlobal.key,
        set: updateFields,
      })
      .returning();

    return result;
  }

  private mergeProviderApiKey(
    incomingKey: string | undefined,
    existingKey: string | undefined
  ): string | undefined {
    if (incomingKey === undefined) return existingKey;
    if (incomingKey === null || incomingKey.trim() === "") return existingKey;
    return incomingKey;
  }

  /**
   * Helper function to merge LLM config intelligently, preserving existing API keys
   */
  private mergeLlmConfig(
    existing: PlatformSettings['llmConfig'] | null | undefined,
    incoming: PlatformSettings['llmConfig'] | null | undefined
  ): PlatformSettings['llmConfig'] {
    if (!incoming) return existing || {};
    if (!existing) return incoming;

    return {
      openai: incoming.openai
        ? {
            enabled: incoming.openai.enabled ?? existing.openai?.enabled ?? false,
            model: incoming.openai.model || existing.openai?.model || "gpt-4",
            apiKey: this.mergeProviderApiKey(incoming.openai.apiKey, existing.openai?.apiKey),
          }
        : existing.openai,
      googleGemini: incoming.googleGemini
        ? {
            enabled: incoming.googleGemini.enabled ?? existing.googleGemini?.enabled ?? false,
            model: incoming.googleGemini.model || existing.googleGemini?.model || "gemini-pro",
            apiKey: this.mergeProviderApiKey(
              incoming.googleGemini.apiKey,
              existing.googleGemini?.apiKey
            ),
          }
        : existing.googleGemini,
      openRouter: incoming.openRouter
        ? {
            enabled: incoming.openRouter.enabled ?? existing.openRouter?.enabled ?? false,
            defaultModel: incoming.openRouter.defaultModel || existing.openRouter?.defaultModel || "openai/gpt-4",
            apiKey: this.mergeProviderApiKey(incoming.openRouter.apiKey, existing.openRouter?.apiKey),
          }
        : existing.openRouter,
      visionModel: incoming.visionModel !== undefined ? incoming.visionModel : existing.visionModel,
      aiBuilderModel: incoming.aiBuilderModel !== undefined ? incoming.aiBuilderModel : existing.aiBuilderModel,
    };
  }

  async upsertPlatformSettings(
    clientId: string,
    settings: Partial<Omit<InsertPlatformSettings, "clientId">>
  ): Promise<PlatformSettings> {
    try {
      // Get existing settings to merge with
      const existing = await this.getPlatformSettings(clientId);

      // Build update object, only including fields that are provided (not undefined)
      const updateFields: any = {
        updatedAt: new Date(),
      };

      // Only update fields that are explicitly provided
      if (settings.branding !== undefined) updateFields.branding = settings.branding;
      if (settings.domain !== undefined) updateFields.domain = settings.domain;
      if (settings.emailTemplates !== undefined) updateFields.emailTemplates = settings.emailTemplates;
      if (settings.storageProvider !== undefined) updateFields.storageProvider = settings.storageProvider;
      if (settings.storageConfig !== undefined) updateFields.storageConfig = settings.storageConfig;
      if (settings.domainWhitelist !== undefined) updateFields.domainWhitelist = settings.domainWhitelist;
      if (settings.videoRecordingResolution !== undefined) updateFields.videoRecordingResolution = settings.videoRecordingResolution;
      if (settings.systemPrompts !== undefined) updateFields.systemPrompts = settings.systemPrompts;
      if (settings.language !== undefined) updateFields.language = settings.language;

      // Merge LLM config intelligently to preserve existing API keys
      if (settings.llmConfig !== undefined) {
        updateFields.llmConfig = this.mergeLlmConfig(existing?.llmConfig, settings.llmConfig);
      }

      const [result] = await db
        .insert(platformSettings)
        .values({
          clientId,
          ...settings,
          updatedAt: new Date(),
        } as InsertPlatformSettings)
        .onConflictDoUpdate({
          target: platformSettings.clientId,
          set: updateFields,
        })
        .returning();
      return result;
    } catch (error: any) {
      // Handle case where language column doesn't exist yet in production database
      // This can happen if the migration hasn't been run yet
      if (error?.message?.includes("column") && error?.message?.includes("language") && settings.language !== undefined) {
        console.warn("[Storage] Language column doesn't exist yet, retrying without language field");
        // Retry without the language field
        const { language, ...settingsWithoutLanguage } = settings;
        const existing = await this.getPlatformSettings(clientId);
        const updateFieldsWithoutLanguage: any = {
          updatedAt: new Date(),
        };
        if (settingsWithoutLanguage.branding !== undefined) updateFieldsWithoutLanguage.branding = settingsWithoutLanguage.branding;
        if (settingsWithoutLanguage.domain !== undefined) updateFieldsWithoutLanguage.domain = settingsWithoutLanguage.domain;
        if (settingsWithoutLanguage.emailTemplates !== undefined) updateFieldsWithoutLanguage.emailTemplates = settingsWithoutLanguage.emailTemplates;
        if (settingsWithoutLanguage.storageProvider !== undefined) updateFieldsWithoutLanguage.storageProvider = settingsWithoutLanguage.storageProvider;
        if (settingsWithoutLanguage.storageConfig !== undefined) updateFieldsWithoutLanguage.storageConfig = settingsWithoutLanguage.storageConfig;
        if (settingsWithoutLanguage.domainWhitelist !== undefined) updateFieldsWithoutLanguage.domainWhitelist = settingsWithoutLanguage.domainWhitelist;
        if (settingsWithoutLanguage.videoRecordingResolution !== undefined) updateFieldsWithoutLanguage.videoRecordingResolution = settingsWithoutLanguage.videoRecordingResolution;
        if (settingsWithoutLanguage.systemPrompts !== undefined) updateFieldsWithoutLanguage.systemPrompts = settingsWithoutLanguage.systemPrompts;
        if (settingsWithoutLanguage.llmConfig !== undefined) {
          updateFieldsWithoutLanguage.llmConfig = this.mergeLlmConfig(existing?.llmConfig, settingsWithoutLanguage.llmConfig);
        }
        const [result] = await db
          .insert(platformSettings)
          .values({
            clientId,
            ...settingsWithoutLanguage,
            updatedAt: new Date(),
          } as InsertPlatformSettings)
          .onConflictDoUpdate({
            target: platformSettings.clientId,
            set: updateFieldsWithoutLanguage,
          })
          .returning();
        return result;
      }
      // Re-throw other errors
      throw error;
    }
  }

  /**
   * Copy LLM config (API keys and models) to all client accounts
   * Preserves each client's other settings (branding, domain, etc.)
   */
  async copyLlmConfigToAllClients(llmConfig: PlatformSettings['llmConfig']): Promise<void> {
    try {
      if (!llmConfig) {
        console.warn("[Storage] copyLlmConfigToAllClients: No LLM config provided");
        return;
      }

      // Get all clients
      const allClients = await this.getAllClients();
      
      if (allClients.length === 0) {
        console.log("[Storage] copyLlmConfigToAllClients: No clients found, skipping");
        return;
      }

      console.log(`[Storage] copyLlmConfigToAllClients: Copying LLM config to ${allClients.length} clients`);

      // For each client, merge LLM config into their existing settings
      for (const client of allClients) {
        try {
          // Get current platform settings for this client
          const currentSettings = await this.getPlatformSettings(client.id);
          const currentLlmConfig = currentSettings?.llmConfig || {};
          
          // Intelligently merge LLM config: preserve existing API keys if source doesn't have them
          const mergedLlmConfig: PlatformSettings['llmConfig'] = {
            // OpenAI: merge config, preserve existing apiKey if source doesn't have one
            openai: llmConfig.openai ? {
              enabled: llmConfig.openai.enabled ?? currentLlmConfig.openai?.enabled ?? false,
              model: llmConfig.openai.model || currentLlmConfig.openai?.model || "gpt-4",
              // Only overwrite apiKey if source has one, otherwise preserve client's existing key
              apiKey: llmConfig.openai.apiKey || currentLlmConfig.openai?.apiKey,
            } : currentLlmConfig.openai,
            
            // Google Gemini: merge config, preserve existing apiKey if source doesn't have one
            googleGemini: llmConfig.googleGemini ? {
              enabled: llmConfig.googleGemini.enabled ?? currentLlmConfig.googleGemini?.enabled ?? false,
              model: llmConfig.googleGemini.model || currentLlmConfig.googleGemini?.model || "gemini-pro",
              // Only overwrite apiKey if source has one, otherwise preserve client's existing key
              apiKey: llmConfig.googleGemini.apiKey || currentLlmConfig.googleGemini?.apiKey,
            } : currentLlmConfig.googleGemini,
            
            // OpenRouter: merge config, preserve existing apiKey if source doesn't have one
            openRouter: llmConfig.openRouter ? {
              enabled: llmConfig.openRouter.enabled ?? currentLlmConfig.openRouter?.enabled ?? false,
              defaultModel: llmConfig.openRouter.defaultModel || currentLlmConfig.openRouter?.defaultModel || "openai/gpt-4",
              // Only overwrite apiKey if source has one, otherwise preserve client's existing key
              apiKey: llmConfig.openRouter.apiKey || currentLlmConfig.openRouter?.apiKey,
            } : currentLlmConfig.openRouter,
            
            // Copy vision model and AI builder model from source (these are not API keys)
            visionModel: llmConfig.visionModel !== undefined ? llmConfig.visionModel : currentLlmConfig.visionModel,
            aiBuilderModel: llmConfig.aiBuilderModel !== undefined ? llmConfig.aiBuilderModel : currentLlmConfig.aiBuilderModel,
          };
          
          // Merge LLM config into existing settings
          // Preserve all other settings (branding, domain, etc.)
          const mergedSettings: Partial<Omit<InsertPlatformSettings, "clientId">> = {
            ...(currentSettings ? {
              branding: currentSettings.branding,
              domain: currentSettings.domain,
              emailTemplates: currentSettings.emailTemplates,
              storageProvider: currentSettings.storageProvider,
              storageConfig: currentSettings.storageConfig,
              domainWhitelist: currentSettings.domainWhitelist,
              videoRecordingResolution: currentSettings.videoRecordingResolution,
              systemPrompts: currentSettings.systemPrompts,
            } : {}),
            // Use the intelligently merged LLM config
            llmConfig: mergedLlmConfig,
          };

          // Upsert the merged settings
          await this.upsertPlatformSettings(client.id, mergedSettings);
        } catch (clientError: any) {
          // Log error but continue with other clients
          console.error(`[Storage] copyLlmConfigToAllClients: Error copying to client ${client.id} (${client.name}):`, clientError);
        }
      }

      console.log(`[Storage] copyLlmConfigToAllClients: Successfully copied LLM config to all clients`);
    } catch (error: any) {
      console.error("[Storage] copyLlmConfigToAllClients: Error:", error);
      throw error;
    }
  }

  // User Management methods
  async getUsersForClient(clientId: string): Promise<(User & { clientRole: string })[]> {
    const result = await db
      .select({
        id: users.id,
        email: users.email,
        password: users.password,
        role: users.role,
        googleId: users.googleId,
        googleEmail: users.googleEmail,
        auth0Id: users.auth0Id,
        firstName: users.firstName,
        lastName: users.lastName,
        avatarUrl: users.avatarUrl,
        twoFactorEnabled: users.twoFactorEnabled,
        twoFactorSecret: users.twoFactorSecret,
        active: users.active,
        isSuperAdmin: users.isSuperAdmin,
        createdAt: users.createdAt,
        updatedAt: users.updatedAt,
        clientRole: clientUsers.role,
      })
      .from(users)
      .innerJoin(clientUsers, eq(users.id, clientUsers.userId))
      .where(eq(clientUsers.clientId, clientId));
    return result;
  }

  async getUser(userId: string): Promise<User | undefined> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return user || undefined;
  }

  async getUserByGoogleId(googleId: string): Promise<User | undefined> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.googleId, googleId))
      .limit(1);
    return user || undefined;
  }

  async getUserByAuth0Id(auth0Id: string): Promise<User | undefined> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.auth0Id, auth0Id))
      .limit(1);
    return user || undefined;
  }

  async getClientUsersForUser(userId: string): Promise<Array<{ clientId: string; role: string; userId: string; id: string }>> {
    const result = await db
      .select({
        id: clientUsers.id,
        userId: clientUsers.userId,
        clientId: clientUsers.clientId,
        role: clientUsers.role,
      })
      .from(clientUsers)
      .where(eq(clientUsers.userId, userId));
    return result;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    return user || undefined;
  }

  async createUser(userData: InsertUser): Promise<User> {
    const [user] = await db.insert(users).values([userData]).returning();
    return user;
  }

  async updateUser(userId: string, userData: Partial<InsertUser>): Promise<User> {
    const [user] = await db
      .update(users)
      .set({ ...userData, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    return user;
  }

  async deleteUser(userId: string): Promise<void> {
    await db.delete(users).where(eq(users.id, userId));
  }

  async addUserToClient(clientId: string, userId: string, role: string): Promise<ClientUser> {
    const [clientUser] = await db
      .insert(clientUsers)
      .values({
        clientId,
        userId,
        role,
      } as InsertClientUser)
      .returning();
    return clientUser;
  }

  async updateClientUserRole(clientId: string, userId: string, role: string): Promise<ClientUser> {
    const [clientUser] = await db
      .update(clientUsers)
      .set({ role })
      .where(and(eq(clientUsers.clientId, clientId), eq(clientUsers.userId, userId)))
      .returning();
    return clientUser;
  }

  async removeUserFromClient(clientId: string, userId: string): Promise<void> {
    await db
      .delete(clientUsers)
      .where(and(eq(clientUsers.clientId, clientId), eq(clientUsers.userId, userId)));
  }

  // User Access Permissions
  async getUserAccessPermissions(userId: string, clientId: string): Promise<UserAccessPermission[]> {
    return await db
      .select()
      .from(userAccessPermissions)
      .where(and(eq(userAccessPermissions.userId, userId), eq(userAccessPermissions.clientId, clientId)));
  }

  async createUserAccessPermission(permission: InsertUserAccessPermission): Promise<UserAccessPermission> {
    const [result] = await db.insert(userAccessPermissions).values([permission]).returning();
    return result;
  }

  async deleteUserAccessPermission(permissionId: string): Promise<void> {
    await db.delete(userAccessPermissions).where(eq(userAccessPermissions.id, permissionId));
  }

  async deleteUserAccessPermissionsByResource(
    userId: string,
    resourceType: string,
    resourceId: string
  ): Promise<void> {
    await db
      .delete(userAccessPermissions)
      .where(
        and(
          eq(userAccessPermissions.userId, userId),
          eq(userAccessPermissions.resourceType, resourceType),
          eq(userAccessPermissions.resourceId, resourceId)
        )
      );
  }

  // User Invites
  async createUserInvite(invite: InsertUserInvite): Promise<UserInvite> {
    const [result] = await db.insert(userInvites).values([invite]).returning();
    return result;
  }

  async getUserInvites(clientId: string): Promise<UserInvite[]> {
    return await db
      .select()
      .from(userInvites)
      .where(eq(userInvites.clientId, clientId))
      .orderBy(desc(userInvites.createdAt));
  }

  async getUserInviteByToken(token: string): Promise<UserInvite | undefined> {
    const [invite] = await db
      .select()
      .from(userInvites)
      .where(eq(userInvites.token, token))
      .limit(1);
    return invite || undefined;
  }

  async acceptUserInvite(token: string, userId: string): Promise<void> {
    await db
      .update(userInvites)
      .set({ acceptedAt: new Date() })
      .where(eq(userInvites.token, token));
    
    // Get the invite to add user to client
    const invite = await this.getUserInviteByToken(token);
    if (invite) {
      await this.addUserToClient(invite.clientId, userId, invite.role);
    }
  }

  async deleteUserInvite(inviteId: string): Promise<void> {
    await db.delete(userInvites).where(eq(userInvites.id, inviteId));
  }

  // Liveness check methods
  async createLivenessCheck(insertData: Omit<InsertLivenessCheck, "id" | "createdAt">): Promise<LivenessCheck> {
    const [check] = await db.insert(livenessChecks).values([insertData]).returning();
    return check;
  }

  async getLivenessChecksBySubmission(submissionId: string): Promise<LivenessCheck[]> {
    return await db
      .select()
      .from(livenessChecks)
      .where(eq(livenessChecks.submissionId, submissionId))
      .orderBy(asc(livenessChecks.attemptNumber));
  }

  async getLivenessChecksByAssessment(assessmentId: string): Promise<LivenessCheck[]> {
    return await db
      .select()
      .from(livenessChecks)
      .where(eq(livenessChecks.assessmentId, assessmentId))
      .orderBy(desc(livenessChecks.createdAt));
  }

  async updateLivenessCheckApproval(id: string, approved: boolean): Promise<LivenessCheck> {
    const [updated] = await db
      .update(livenessChecks)
      .set({ adminApproved: approved })
      .where(eq(livenessChecks.id, id))
      .returning();
    return updated;
  }

  async getLivenessCheck(id: string): Promise<LivenessCheck | undefined> {
    const [check] = await db
      .select()
      .from(livenessChecks)
      .where(eq(livenessChecks.id, id))
      .limit(1);
    return check || undefined;
  }

  // =============================================================================
  // SUBSCRIPTION & CREDIT SYSTEM METHODS
  // =============================================================================

  // Subscription Plans
  async getSubscriptionPlans(): Promise<SubscriptionPlan[]> {
    return await db
      .select()
      .from(subscriptionPlans)
      .orderBy(asc(subscriptionPlans.monthlyCredits));
  }

  async getSubscriptionPlan(id: string): Promise<SubscriptionPlan | undefined> {
    const [plan] = await db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.id, id))
      .limit(1);
    return plan || undefined;
  }

  async createSubscriptionPlan(insertPlan: InsertSubscriptionPlan): Promise<SubscriptionPlan> {
    const [plan] = await db.insert(subscriptionPlans).values([insertPlan]).returning();
    return plan;
  }

  async updateSubscriptionPlan(id: string, updatePlan: Partial<InsertSubscriptionPlan>): Promise<SubscriptionPlan> {
    const [updated] = await db
      .update(subscriptionPlans)
      .set({ ...updatePlan, updatedAt: new Date() })
      .where(eq(subscriptionPlans.id, id))
      .returning();
    return updated;
  }

  async deleteSubscriptionPlan(id: string): Promise<void> {
    await db.delete(subscriptionPlans).where(eq(subscriptionPlans.id, id));
  }

  // Subscriptions
  async getSubscriptionByClientId(clientId: string): Promise<Subscription | undefined> {
    const [subscription] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.clientId, clientId))
      .limit(1);
    return subscription || undefined;
  }

  async createSubscription(insertSubscription: InsertSubscription): Promise<Subscription> {
    const [subscription] = await db.insert(subscriptions).values([insertSubscription]).returning();
    return subscription;
  }

  async updateSubscription(id: string, updateSubscription: Partial<InsertSubscription>): Promise<Subscription> {
    const [updated] = await db
      .update(subscriptions)
      .set({ ...updateSubscription, updatedAt: new Date() })
      .where(eq(subscriptions.id, id))
      .returning();
    return updated;
  }

  async getActiveSubscriptions(): Promise<Subscription[]> {
    return await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.status, "active"))
      .orderBy(asc(subscriptions.currentPeriodEnd));
  }

  // Client Credits
  async getClientCredits(clientId: string): Promise<ClientCredits | undefined> {
    const [credits] = await db
      .select()
      .from(clientCredits)
      .where(eq(clientCredits.clientId, clientId))
      .limit(1);
    return credits || undefined;
  }

  async createClientCredits(insertCredits: InsertClientCredits): Promise<ClientCredits> {
    const [credits] = await db.insert(clientCredits).values([insertCredits]).returning();
    return credits;
  }

  async updateClientCredits(clientId: string, updateCredits: Partial<InsertClientCredits>): Promise<ClientCredits> {
    const [updated] = await db
      .update(clientCredits)
      .set({ ...updateCredits, updatedAt: new Date() })
      .where(eq(clientCredits.clientId, clientId))
      .returning();
    return updated;
  }

  async updateClientCreditsBalance(clientId: string, newBalance: number): Promise<ClientCredits> {
    const [updated] = await db
      .update(clientCredits)
      .set({ balance: newBalance, updatedAt: new Date() })
      .where(eq(clientCredits.clientId, clientId))
      .returning();
    return updated;
  }

  // Credit Transactions
  async createCreditTransaction(insertTransaction: InsertCreditTransaction): Promise<CreditTransaction> {
    const [transaction] = await db.insert(creditTransactions).values([insertTransaction]).returning();
    return transaction;
  }

  async getCreditTransactions(clientId: string, limit: number = 100): Promise<CreditTransaction[]> {
    return await db
      .select()
      .from(creditTransactions)
      .where(eq(creditTransactions.clientId, clientId))
      .orderBy(desc(creditTransactions.createdAt))
      .limit(limit);
  }

  // Block Credit Costs
  async getBlockCreditCosts(): Promise<BlockCreditCost[]> {
    return await db
      .select()
      .from(blockCreditCosts)
      .orderBy(asc(blockCreditCosts.blockType));
  }

  async getBlockCreditCost(blockType: string): Promise<BlockCreditCost | undefined> {
    const [cost] = await db
      .select()
      .from(blockCreditCosts)
      .where(eq(blockCreditCosts.blockType, blockType))
      .limit(1);
    return cost || undefined;
  }

  async upsertBlockCreditCost(blockType: string, creditCost: number): Promise<BlockCreditCost> {
    const existing = await this.getBlockCreditCost(blockType);
    if (existing) {
      const [updated] = await db
        .update(blockCreditCosts)
        .set({ creditCost, updatedAt: new Date() })
        .where(eq(blockCreditCosts.blockType, blockType))
        .returning();
      return updated;
    } else {
      const [created] = await db
        .insert(blockCreditCosts)
        .values([{ blockType, creditCost }])
        .returning();
      return created;
    }
  }

  // Proctoring Credit Costs
  async getProctoringCreditCosts(): Promise<ProctoringCreditCost[]> {
    return await db
      .select()
      .from(proctoringCreditCosts)
      .orderBy(asc(proctoringCreditCosts.feature));
  }

  async getProctoringCreditCost(feature: string): Promise<ProctoringCreditCost | undefined> {
    const [cost] = await db
      .select()
      .from(proctoringCreditCosts)
      .where(eq(proctoringCreditCosts.feature, feature))
      .limit(1);
    return cost || undefined;
  }

  async upsertProctoringCreditCost(feature: string, creditCost: number): Promise<ProctoringCreditCost> {
    const existing = await this.getProctoringCreditCost(feature);
    if (existing) {
      const [updated] = await db
        .update(proctoringCreditCosts)
        .set({ creditCost, updatedAt: new Date() })
        .where(eq(proctoringCreditCosts.feature, feature))
        .returning();
      return updated;
    } else {
      const [created] = await db
        .insert(proctoringCreditCosts)
        .values([{ feature, creditCost }])
        .returning();
      return created;
    }
  }

  // Super Admin check
  async isSuperAdmin(userId: string): Promise<boolean> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return user?.isSuperAdmin || false;
  }

  // Get all clients (for super admin)
  async getAllClients(): Promise<Client[]> {
    return await db
      .select()
      .from(clients)
      .orderBy(desc(clients.createdAt));
  }
}

export const storage = new Storage();

