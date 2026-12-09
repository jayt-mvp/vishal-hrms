#!/usr/bin/env bash
# One-off recovery for VeHrms-dev after the web bucket was deleted outside CloudFormation
# (deleted by hand on 08 Dec 2026). CloudFormation still lists the bucket, so the SPA upload
# (BucketDeployment) fails with NoSuchBucket and the stack ends in UPDATE_ROLLBACK_FAILED.
#
# 1. finish the rollback, skipping the failed upload
# 2. recreate the bucket with the same name, settings, tags and policy as the template
# Then run `npm run deploy` again.
set -euo pipefail
export AWS_PROFILE="${AWS_PROFILE:-work@cbs}" AWS_REGION="${AWS_REGION:-ap-south-1}"

STACK=VeHrms-dev
BUCKET=vehrms-dev-webbucket12880f5b-hogidloxrn6c
ACCOUNT=511037202902
DISTRIBUTION=E1V7EBRFWK0UHK
AUTODELETE_ROLE=arn:aws:iam::511037202902:role/VeHrms-dev-CustomS3AutoDeleteObjectsCustomResourceP-vrQ4RhtTdWKi

status=$(aws cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].StackStatus' --output text)
if [[ "$status" == UPDATE_ROLLBACK_FAILED ]]; then
  echo "== finishing rollback of $STACK (skipping DeployWebCustomResource253E03A7)"
  aws cloudformation continue-update-rollback --stack-name "$STACK" \
    --resources-to-skip DeployWebCustomResource253E03A7
  aws cloudformation wait stack-rollback-complete --stack-name "$STACK"
fi
echo "== stack: $(aws cloudformation describe-stacks --stack-name "$STACK" --query 'Stacks[0].StackStatus' --output text)"

if aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null; then
  echo "== $BUCKET already exists, leaving it"
else
  echo "== recreating $BUCKET"
  aws s3api create-bucket --bucket "$BUCKET" \
    --create-bucket-configuration LocationConstraint="$AWS_REGION"
fi

aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-encryption --bucket "$BUCKET" --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
aws s3api put-bucket-tagging --bucket "$BUCKET" --tagging \
  'TagSet=[{Key=aws-cdk:auto-delete-objects,Value=true},{Key=aws-cdk:cr-owned:30a4418f,Value=true},{Key=project,Value=ve-hrms},{Key=stage,Value=dev}]'

aws s3api put-bucket-policy --bucket "$BUCKET" --policy "$(cat <<JSON
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Deny", "Principal": {"AWS": "*"}, "Action": "s3:*",
      "Resource": ["arn:aws:s3:::$BUCKET", "arn:aws:s3:::$BUCKET/*"],
      "Condition": {"Bool": {"aws:SecureTransport": "false"}}
    },
    {
      "Effect": "Allow", "Principal": {"AWS": "$AUTODELETE_ROLE"},
      "Action": ["s3:PutBucketPolicy", "s3:GetBucket*", "s3:List*", "s3:DeleteObject*"],
      "Resource": ["arn:aws:s3:::$BUCKET", "arn:aws:s3:::$BUCKET/*"]
    },
    {
      "Effect": "Allow", "Principal": {"Service": "cloudfront.amazonaws.com"}, "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::$BUCKET/*",
      "Condition": {"StringEquals": {"AWS:SourceArn": "arn:aws:cloudfront::$ACCOUNT:distribution/$DISTRIBUTION"}}
    }
  ]
}
JSON
)"

echo "== done. Now run: npm run deploy"
