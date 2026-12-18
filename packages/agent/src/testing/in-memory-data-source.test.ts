import { describeDataSourceContract } from "./data-source-contract.js";
import { FIXTURE } from "./fixture.js";
import { InMemoryAgentDataSource } from "./in-memory-data-source.js";

describeDataSourceContract("InMemoryAgentDataSource", () => new InMemoryAgentDataSource(FIXTURE));
