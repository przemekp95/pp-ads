import {
  Aws,
  CfnParameter,
  aws_cloudfront as cf,
  aws_sqs as sqs,
} from "aws-cdk-lib";

export function segmentAccess(stack, bucket) {
  const viewer = new CfnParameter(stack, "ViewerKeyGroup", {
    type: "String",
    allowedPattern: "[a-zA-Z0-9-]+",
  });
  const access = new cf.CfnOriginAccessControl(stack, "SegmentAccess", {
    originAccessControlConfig: {
      name: stack.stackName + "-segments",
      originAccessControlOriginType: "s3",
      signingBehavior: "always",
      signingProtocol: "sigv4",
    },
  });
  const cache = new cf.CfnCachePolicy(stack, "ImmutableSegments", {
    cachePolicyConfig: {
      name: stack.stackName + "-immutable",
      defaultTtl: 3600,
      minTtl: 0,
      maxTtl: 86400,
      parametersInCacheKeyAndForwardedToOrigin: {
        cookiesConfig: { cookieBehavior: "none" },
        headersConfig: { headerBehavior: "none" },
        queryStringsConfig: { queryStringBehavior: "none" },
        enableAcceptEncodingGzip: false,
      },
    },
  });
  const path = "/published/segments";
  const cdn = new cf.CfnDistribution(stack, "Segments", {
    distributionConfig: {
      enabled: false,
      origins: [
        {
          id: "media",
          domainName: bucket.attrRegionalDomainName,
          originPath: path,
          originAccessControlId: access.ref,
          s3OriginConfig: { originAccessIdentity: "" },
        },
      ],
      defaultCacheBehavior: {
        targetOriginId: "media",
        allowedMethods: ["GET", "HEAD"],
        viewerProtocolPolicy: "https-only",
        trustedKeyGroups: [viewer.valueAsString],
        cachePolicyId: cache.ref,
      },
    },
  });
  return {
    Effect: "Allow",
    Principal: { Service: "cloudfront.amazonaws.com" },
    Action: "s3:GetObject",
    Resource: bucket.attrArn + path + "/*",
    Condition: {
      StringEquals: {
        "AWS:SourceArn":
          "arn:" +
          Aws.PARTITION +
          ":cloudfront::" +
          Aws.ACCOUNT_ID +
          ":distribution/" +
          cdn.ref,
      },
    },
  };
}

export function workQueues(stack) {
  const failed = new sqs.CfnQueue(stack, "FailedWork", {
    sqsManagedSseEnabled: true,
    messageRetentionPeriod: 14 * 86400,
  });
  const work = new sqs.CfnQueue(stack, "Work", {
    sqsManagedSseEnabled: true,
    messageRetentionPeriod: 4 * 86400,
    redrivePolicy: { deadLetterTargetArn: failed.attrArn, maxReceiveCount: 5 },
  });
  new sqs.CfnQueuePolicy(stack, "QueueTls", {
    queues: [work.ref, failed.ref],
    policyDocument: {
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Deny",
          Principal: "*",
          Action: "sqs:*",
          Resource: [work.attrArn, failed.attrArn],
          Condition: { Bool: { "aws:SecureTransport": "false" } },
        },
      ],
    },
  });
}
