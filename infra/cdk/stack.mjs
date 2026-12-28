import { segmentAccess, workQueues } from "./origin.mjs";
import {
  App,
  Stack,
  CfnParameter,
  RemovalPolicy,
  DefaultStackSynthesizer,
  aws_ecs as ecs,
  aws_budgets as budgets,
  aws_ec2 as ec2,
  aws_s3 as s3,
  aws_rds as rds,
  aws_iam as iam,
  aws_cloudwatch as cw,
} from "aws-cdk-lib";

function service(stack, name, port, network, cluster, bucket, alarmTopic) {
  const role = new iam.CfnRole(stack, name + "Role", {
    assumeRolePolicyDocument: {
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Principal: { Service: "ecs-tasks.amazonaws.com" },
          Action: "sts:AssumeRole",
        },
      ],
    },
    policies:
      name === "ads"
        ? undefined
        : [
            {
              policyName: "MediaPrefix",
              policyDocument: {
                Version: "2012-10-17",
                Statement: [
                  {
                    Effect: "Allow",
                    Action: name === "stream" ? "s3:GetObject" : "s3:PutObject",
                    Resource:
                      bucket.attrArn +
                      (name === "stream" ? "/published/*" : "/incoming/*"),
                  },
                ],
              },
            },
          ],
  });
  const image = new CfnParameter(stack, name + "Image", {
    type: "String",
    allowedPattern: ".+@sha256:[0-9a-f]{64}",
  });
  const task = new ecs.CfnTaskDefinition(stack, name + "Task", {
    cpu: "512",
    memory: "1024",
    networkMode: "awsvpc",
    requiresCompatibilities: ["FARGATE"],
    taskRoleArn: role.attrArn,
    containerDefinitions: [
      {
        name,
        image: image.valueAsString,
        essential: true,
        portMappings: [{ containerPort: port }],
      },
    ],
  });
  const app = new ecs.CfnService(stack, name + "Service", {
    cluster: cluster.ref,
    taskDefinition: task.ref,
    desiredCount: 2,
    launchType: "FARGATE",
    networkConfiguration: {
      awsvpcConfiguration: { ...network, assignPublicIp: "DISABLED" },
    },
  });
  new cw.CfnAlarm(stack, name + "CpuAlarm", {
    namespace: "AWS/ECS",
    metricName: "CPUUtilization",
    dimensions: [
      { name: "ClusterName", value: cluster.ref },
      { name: "ServiceName", value: app.attrName },
    ],
    evaluationPeriods: 3,
    period: 60,
    statistic: "Average",
    threshold: 80,
    comparisonOperator: "GreaterThanThreshold",
    alarmActions: [alarmTopic],
  });
}
function regional(app, region) {
  const stack = new Stack(app, "PP-" + region, {
    env: { region },
    synthesizer: new DefaultStackSynthesizer({
      generateBootstrapVersionRule: false,
    }),
  });
  // One unfiltered budget for a dedicated account, including global charges.
  if (region === "eu-central-1") {
    const amount = new CfnParameter(stack, "MonthlyLimitUsd", {
      type: "Number",
      minValue: 0.01,
    }).valueAsNumber;
    const address = new CfnParameter(stack, "BudgetEmail", {
      type: "String",
      noEcho: true,
      allowedPattern: "[^ @]+@[^ @]+[.][^ @]+",
    }).valueAsString;
    new budgets.CfnBudget(stack, "AccountBudget", {
      budget: {
        budgetType: "COST",
        timeUnit: "MONTHLY",
        budgetLimit: { amount, unit: "USD" },
      },
      notificationsWithSubscribers: [70, 90, 100].map((threshold) => ({
        notification: {
          notificationType: "ACTUAL",
          comparisonOperator: "GREATER_THAN",
          thresholdType: "PERCENTAGE",
          threshold,
        },
        subscribers: [{ subscriptionType: "EMAIL", address }],
      })),
    });
  }
  const subnets = new CfnParameter(stack, "PrivateSubnets", {
    type: "List<AWS::EC2::Subnet::Id>",
  }).valueAsList;
  const vpcId = new CfnParameter(stack, "Vpc", { type: "AWS::EC2::VPC::Id" })
    .valueAsString;
  const topic = new CfnParameter(stack, "AlarmTopicArn", { type: "String" })
    .valueAsString;
  const bucket = new s3.CfnBucket(stack, "Media", {
    publicAccessBlockConfiguration: {
      blockPublicAcls: true,
      blockPublicPolicy: true,
      ignorePublicAcls: true,
      restrictPublicBuckets: true,
    },
    versioningConfiguration: { status: "Enabled" },
    bucketEncryption: {
      serverSideEncryptionConfiguration: [
        { serverSideEncryptionByDefault: { sseAlgorithm: "AES256" } },
      ],
    },
  });
  bucket.applyRemovalPolicy(RemovalPolicy.RETAIN);
  workQueues(stack);
  new s3.CfnBucketPolicy(stack, "TlsOnly", {
    bucket: bucket.ref,
    policyDocument: {
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Deny",
          Principal: "*",
          Action: "s3:*",
          Resource: [bucket.attrArn, bucket.attrArn + "/*"],
          Condition: { Bool: { "aws:SecureTransport": "false" } },
        },
        segmentAccess(stack, bucket),
      ],
    },
  });
  const cluster = new ecs.CfnCluster(stack, "Cluster");
  const dbIngress = [];
  for (const [name, port] of [
    ["ads", 4321],
    ["stream", 4322],
    ["hub", 8093],
  ]) {
    const sg = new ec2.CfnSecurityGroup(stack, name + "SG", {
      groupDescription: name + " tasks",
      vpcId,
    });
    service(
      stack,
      name,
      port,
      { subnets, securityGroups: [sg.attrGroupId] },
      cluster,
      bucket,
      topic,
    );
    if (name !== "hub")
      dbIngress.push({
        ipProtocol: "tcp",
        fromPort: 1521,
        toPort: 1521,
        sourceSecurityGroupId: sg.attrGroupId,
      });
  }
  const group = new ec2.CfnSecurityGroup(stack, "DBSG", {
    vpcId,
    groupDescription: "Oracle clients",
    securityGroupIngress: dbIngress,
  });
  const dbSubnets = new rds.CfnDBSubnetGroup(stack, "DBSubnets", {
    dbSubnetGroupDescription: "Private DB subnets",
    subnetIds: subnets,
  });
  const db = new rds.CfnDBInstance(stack, "Oracle", {
    engine: "oracle-se2",
    licenseModel: "license-included",
    dbInstanceClass: new CfnParameter(stack, "OracleInstanceClass", {
      type: "String",
      allowedPattern: "db[.][a-z0-9]+[.][a-z0-9]+",
    }).valueAsString,
    allocatedStorage: "100",
    masterUsername: "ppowner",
    manageMasterUserPassword: true,
    backupRetentionPeriod: 14,
    storageEncrypted: true,
    multiAz: true,
    publiclyAccessible: false,
    dbSubnetGroupName: dbSubnets.ref,
    vpcSecurityGroups: [group.attrGroupId],
  });
  db.applyRemovalPolicy(RemovalPolicy.SNAPSHOT);
}
export function synthesize(outdir) {
  const app = new App({
    outdir,
    autoSynth: false,
    analyticsReporting: false,
    context: {
      "aws:cdk:version-reporting": false,
      "@aws-cdk/core:validateAgainstDefaultRules": true,
    },
  });
  for (const region of ["eu-central-1", "eu-west-1"]) regional(app, region);
  return app.synth();
}
