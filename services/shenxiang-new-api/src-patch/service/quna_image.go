package service

import (
	"errors"
	"image"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/gin-gonic/gin"
)

const qunaImageOutputKey = "quna_image_verified_output"

// A fallback shares the original reservation. Move only its channel attribution
// while the same task still holds that reservation and can accept a result.
func CheckpointQunaImageReservation(c *gin.Context, info *relaycommon.RelayInfo) error {
	taskID := Seedream55TaskID(c)
	if taskID == "" {
		return nil
	}
	previous := c.GetInt(seedream55ReservedChannelKey)
	if !c.GetBool(Seedream55ReservationCheckpointedKey) || previous <= 0 || info.ChannelId <= 0 || info.FinalPreConsumedQuota <= 0 {
		return errors.New("missing image task reservation")
	}
	if previous == info.ChannelId {
		return nil
	}
	result := model.DB.Model(&model.Task{}).
		Where("task_id = ? AND user_id = ? AND platform = ? AND status = ?", taskID, info.UserId, constant.TaskPlatformPlaygroundImage, model.TaskStatusInProgress).
		Where("channel_id = ? AND quota = ?", previous, info.FinalPreConsumedQuota).
		Update("channel_id", info.ChannelId)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return errors.New("image task reservation is no longer active")
	}
	c.Set(seedream55ReservedChannelKey, info.ChannelId)
	return nil
}

func RecordQunaImageOutput(c *gin.Context, size image.Point) {
	c.Set(qunaImageOutputKey, size)
}
