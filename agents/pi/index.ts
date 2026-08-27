/**
 * AI Development Agents — Recuerdos Pipeline
 *
 * 5-role agent pipeline for the Recuerdos project.
 */
import { Agent, AgentTool } from "@earendil-works/pi-agent-core";
import { createOrchestratorAgent } from "./orchestrator";
import { createPlannerAgent } from "./planner";
import { createDesignerAgent } from "./designer";
import { createBuilderAgent } from "./builder";
import { createReviewerAgent } from "./reviewer";

export interface AgentPipeline {
  orchestrator: Agent;
  planner: Agent;
  designer: Agent;
  builder: Agent;
  reviewer: Agent;
}

export function createPipeline(
  model: any,
  tools: AgentTool<any>[] = []
): AgentPipeline {
  return {
    orchestrator: createOrchestratorAgent(model, tools),
    planner: createPlannerAgent(model, tools),
    designer: createDesignerAgent(model, tools),
    builder: createBuilderAgent(model, tools),
    reviewer: createReviewerAgent(model, tools),
  };
}

export {
  createOrchestratorAgent,
  createPlannerAgent,
  createDesignerAgent,
  createBuilderAgent,
  createReviewerAgent,
};
