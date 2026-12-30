package datasheet

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestCustom_ClampNegativeCosts(t *testing.T) {
	neg, zero, pos := -0.001, 0.0, 0.005
	row := convertEntryToTablePricing("gpt-4o", Entry{
		Provider:                  "openai",
		Mode:                      "chat",
		InputCostPerToken:         &neg,
		OutputCostPerToken:        &zero,
		CacheReadInputTokenCost:   &pos,
		CacheCreationInputTokenCost: nil,
	})
	require.NotNil(t, row.InputCostPerToken)
	assert.Equal(t, 0.0, *row.InputCostPerToken)
	assert.Equal(t, -0.001, neg, "must not mutate source entry pointer")
	require.NotNil(t, row.OutputCostPerToken)
	assert.Equal(t, 0.0, *row.OutputCostPerToken)
	require.NotNil(t, row.CacheReadInputTokenCost)
	assert.Equal(t, 0.005, *row.CacheReadInputTokenCost)
	assert.Nil(t, row.CacheCreationInputTokenCost)
}
