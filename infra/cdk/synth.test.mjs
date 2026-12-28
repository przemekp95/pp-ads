import "./no-network.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { synthesize } from "./stack.mjs";

function resources(t, type) {
  return Object.values(t.Resources).filter((r) => r.Type === "AWS::" + type);
}
function privateStorage(t) {
  const buckets = resources(t, "S3::Bucket");
  assert.equal(buckets.length, 1);
  for (const { Properties: p, DeletionPolicy } of buckets) {
    assert.deepEqual(
      p.PublicAccessBlockConfiguration,
      {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      "public bucket",
    );
    assert.equal(p.AccessControl, undefined);
    assert.equal(p.VersioningConfiguration.Status, "Enabled");
    assert.equal(
      p.BucketEncryption.ServerSideEncryptionConfiguration[0]
        .ServerSideEncryptionByDefault.SSEAlgorithm,
      "AES256",
    );
    assert.equal(DeletionPolicy, "Retain");
  }
  const policies = resources(t, "S3::BucketPolicy");
  assert.equal(policies.length, 1);
  const [deny] = policies[0].Properties.PolicyDocument.Statement;
  assert.equal(deny.Effect, "Deny");
  assert.equal(deny.Condition.Bool["aws:SecureTransport"], "false");
  assert.ok(
    !policies.some((p) =>
      p.Properties.PolicyDocument.Statement.some((s) => s.Effect === "Allow"),
    ),
  );
}
test("offline synthesis protects both regional templates", (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), "pp-synth-"));
  ctx.after(() => rmSync(dir, { recursive: true, force: true }));
  const assembly = synthesize(dir);
  assert.deepEqual(assembly.stacks.map((s) => s.environment.region).sort(), [
    "eu-central-1",
    "eu-west-1",
  ]);
  for (const { template: t } of assembly.stacks) {
    privateStorage(t);
    const bad = structuredClone(t);
    resources(
      bad,
      "S3::Bucket",
    )[0].Properties.PublicAccessBlockConfiguration.BlockPublicPolicy = false;
    assert.throws(() => privateStorage(bad), /public bucket/);
    const publicRead = structuredClone(t);
    resources(
      publicRead,
      "S3::BucketPolicy",
    )[0].Properties.PolicyDocument.Statement.push({
      Effect: "Allow",
      Principal: "*",
      Action: "s3:GetObject",
      Resource: "*",
    });
    assert.throws(() => privateStorage(publicRead), assert.AssertionError);
    assert.deepEqual(
      t.Resources.DBSG.Properties.SecurityGroupIngress,
      ["ads", "stream"].map((name) => ({
        FromPort: 1521,
        ToPort: 1521,
        IpProtocol: "tcp",
        SourceSecurityGroupId: { "Fn::GetAtt": [name + "SG", "GroupId"] },
      })),
    );
    const [db] = resources(t, "RDS::DBInstance");
    assert.equal(db.Properties.PubliclyAccessible, false);
    assert.equal(db.Properties.StorageEncrypted, true);
    assert.equal(db.Properties.MultiAZ, true);
    assert.equal(db.Properties.ManageMasterUserPassword, true);
    assert.ok(db.Properties.BackupRetentionPeriod >= 7);
    assert.equal(db.DeletionPolicy, "Snapshot");
    const services = resources(t, "ECS::Service");
    assert.equal(services.length, 3);
    for (const { Properties: p } of services) {
      assert.equal(
        p.NetworkConfiguration.AwsvpcConfiguration.AssignPublicIp,
        "DISABLED",
      );
      assert.equal(p.DesiredCount, 2);
    }
    assert.equal(resources(t, "CloudWatch::Alarm").length, 3);
    const tasks = resources(t, "ECS::TaskDefinition");
    assert.deepEqual(
      tasks.map((r) => r.Properties.ContainerDefinitions[0].Name).sort(),
      ["ads", "hub", "stream"],
    );
    const roles = resources(t, "IAM::Role");
    assert.equal(roles.length, 3);
    assert.equal(
      new Set(tasks.map((r) => JSON.stringify(r.Properties.TaskRoleArn))).size,
      3,
    );
    assert.equal(t.Resources.adsRole.Properties.Policies, undefined);
    for (const [name, action, prefix] of [
      ["hub", "s3:PutObject", "/incoming/*"],
      ["stream", "s3:GetObject", "/published/*"],
    ]) {
      assert.deepEqual(
        t.Resources[name + "Role"].Properties.Policies[0].PolicyDocument
          .Statement,
        [
          {
            Effect: "Allow",
            Action: action,
            Resource: {
              "Fn::Join": ["", [{ "Fn::GetAtt": ["Media", "Arn"] }, prefix]],
            },
          },
        ],
      );
    }
    for (const { Properties: p } of roles) {
      assert.equal(p.ManagedPolicyArns, undefined);
      for (const policy of p.Policies ?? []) {
        for (const statement of policy.PolicyDocument.Statement) {
          assert.ok(
            ["s3:GetObject", "s3:PutObject"].includes(statement.Action),
          );
          assert.notEqual(statement.Resource, "*");
        }
      }
    }
  }
});

test("one monthly account limit covers both regions and global charges", (ctx) => {
  const dir = mkdtempSync(join(tmpdir(), "pp-budget-"));
  ctx.after(() => rmSync(dir, { recursive: true, force: true }));
  const { stacks } = synthesize(dir);
  const budgets = stacks.flatMap((s) =>
    resources(s.template, "Budgets::Budget"),
  );
  assert.equal(budgets.length, 1);
  const primary = stacks.find(
    (s) => s.environment.region === "eu-central-1",
  ).template;
  assert.deepEqual(primary.Parameters.MonthlyLimitUsd, {
    Type: "Number",
    MinValue: 0.01,
  });
  assert.deepEqual(primary.Parameters.BudgetEmail, {
    Type: "String",
    NoEcho: true,
    AllowedPattern: "[^ @]+@[^ @]+[.][^ @]+",
  });
  assert.deepEqual(budgets[0].Properties, {
    Budget: {
      BudgetType: "COST",
      TimeUnit: "MONTHLY",
      BudgetLimit: { Amount: { Ref: "MonthlyLimitUsd" }, Unit: "USD" },
    },
    NotificationsWithSubscribers: [70, 90, 100].map((Threshold) => ({
      Notification: {
        NotificationType: "ACTUAL",
        ComparisonOperator: "GREATER_THAN",
        ThresholdType: "PERCENTAGE",
        Threshold,
      },
      Subscribers: [
        { SubscriptionType: "EMAIL", Address: { Ref: "BudgetEmail" } },
      ],
    })),
  });
});
